// Price Signal · background.js (Fase 1)
// Service worker: lectura de precios, historial, alertas, insignia y notificaciones.
// Todos los listeners se registran de forma síncrona en el nivel superior. Los mensajes que responden de forma
// asíncrona devuelven true.

import './parser.js';
import './metrics.js';

const P = globalThis.PPParser;
const M = globalThis.PPMetrics;

const MS_MIN = 60 * 1000;
const CLAVE_PRODUCTOS = 'productos';
const MAX_PRODUCTOS = 15;
const MAX_TIENDAS = 5;
const MAX_ANCLAJES = 5;
const INTERVALO = { min: 60, max: 7200, defecto: 360 };       // minutos: 1 h a 5 días
const AJUSTES_DEFECTO = {
  rearme: 0,
  umbralCaida: 15,
  intervaloMin: INTERVALO.defecto,
  escalarJs: true,
  sugerir: true,
  leerPaginasVistas: true,
  monedaDestino: 'original',
  avisoCualquierCambio: false,
};
// Tasas de cambio: una sola descarga por día, desde una API pública sin clave. Base USD.
const URL_TASAS = 'https://open.er-api.com/v6/latest/USD';
const BASE_TASAS = 'USD';
const MS_DIA_TASAS = 24 * 60 * MS_MIN;
// Lectura automática al visitar la página de una tienda seguida: cada cuánto, y de qué fuentes se acepta.
const INTERVALO_LECTURA_VISTA_MS = 30 * MS_MIN;
const NIVELES_CONFIABLES = new Set(['json-ld', 'microdatos', 'opengraph', 'anclaje']);
const HISTERESIS = 0.02;                                         // banda de 2 % para re-armar el aviso de objetivo
const TIMEOUT_RED_MS = 15000;
const MAX_HTML = 2_000_000;
const LOTE_VENCIDOS = 5;
const DIAS_HISTORIAL = 400;
const ROBOTS_TTL_MS = 60 * MS_MIN;
const ROBOTS_ERROR_TTL_MS = 5 * MS_MIN; // un fallo de red en robots.txt no debe bloquear la tienda una hora
const TIPOS_OFERTA = new Set(['nuevo-minimo', 'objetivo', 'caida', 'stock']);
const cacheRobots = new Map();

const ahora = () => Date.now();
const acotar = (valor, min, max) => Math.min(max, Math.max(min, valor));
const numero = (valor, defecto) => (Number.isFinite(Number(valor)) && valor !== '' && valor !== null ? Number(valor) : defecto);
const pausa = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
const anHost = (url) => new URL(url).host;
const esHttps = (url) => {
  try {
    return typeof url === 'string' && url.length <= 2000 && new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};

// ---------- Cola: una tarea a la vez para no mezclar escrituras ----------

let colaTareas = Promise.resolve();
function enCola(tarea) {
  const resultado = colaTareas.then(tarea);
  colaTareas = resultado.catch(() => {});
  return resultado;
}

// ---------- Almacenamiento: local (datos y ajustes, solo en este equipo), session (estado temporal) ----------

async function leerProductos() {
  const { [CLAVE_PRODUCTOS]: lista } = await chrome.storage.local.get(CLAVE_PRODUCTOS);
  return Array.isArray(lista) ? lista : [];
}

async function guardarProductos(lista) {
  await chrome.storage.local.set({ [CLAVE_PRODUCTOS]: lista });
}

async function leerAjustes() {
  const guardados = await chrome.storage.local.get(AJUSTES_DEFECTO);
  return { ...AJUSTES_DEFECTO, ...guardados };
}

// ---------- Dinero ----------

function decimalesDe(moneda) {
  return P.DECIMALES_POR_MONEDA[moneda ?? 'MXN'] ?? 2;
}

function formatear(minor, moneda) {
  const decimales = decimalesDe(moneda);
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: moneda ?? 'MXN',
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(minor / 10 ** decimales);
}

function objetivoAMinor(valor, moneda) {
  const mayor = numero(valor, NaN);
  if (!Number.isFinite(mayor) || mayor <= 0) return null;
  return Math.round(mayor * 10 ** decimalesDe(moneda));
}

// Valor en pesos/dólares (texto o número) a unidades mínimas. Vacío = null.
function aMinor(valor, moneda, permitirCero = false) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const mayor = Number(valor);
  if (!Number.isFinite(mayor) || mayor < 0 || (mayor === 0 && !permitirCero)) return null;
  return Math.round(mayor * 10 ** decimalesDe(moneda));
}

// Entero válido (minor) o null.
const entero = (valor, minimo) => (Number.isInteger(valor) && valor >= minimo ? valor : null);

// ---------- Saneado de entradas ----------

function normalizarTexto(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function listaDeTextos(entrada, maximo = 20) {
  if (!Array.isArray(entrada)) return [];
  const limpios = entrada.map((v) => String(v ?? '').trim().slice(0, 40)).filter(Boolean);
  return [...new Set(limpios)].slice(0, maximo);
}

// Campos de texto editables. Los importes (objetivo, envío, impuestos) se tratan en asignarMontos.
function sanearCampos(cambios) {
  const limpios = {};
  if ('nombre' in cambios) limpios.nombre = String(cambios.nombre ?? '').trim().slice(0, 200);
  if ('tags' in cambios) limpios.tags = listaDeTextos(cambios.tags);
  if ('keywords_obligatorias' in cambios) limpios.kwOblig = listaDeTextos(cambios.keywords_obligatorias);
  if ('keywords_excluidas' in cambios) limpios.kwExcl = listaDeTextos(cambios.keywords_excluidas);
  return limpios;
}

// El nombre de la página debe contener todas las palabras obligatorias y ninguna excluida (sin acentos ni mayúsculas).
function cumpleKeywords(nombre, producto) {
  const texto = normalizarTexto(nombre);
  if (!texto) return true;
  const obligatorias = (producto.kwOblig ?? []).map(normalizarTexto);
  const excluidas = (producto.kwExcl ?? []).map(normalizarTexto);
  return obligatorias.every((k) => texto.includes(k)) && !excluidas.some((k) => texto.includes(k));
}

function monedaValida(moneda) {
  return typeof moneda === 'string' && P.DECIMALES_POR_MONEDA[moneda] !== undefined ? moneda : null;
}

function sanearAnclajes(entrada) {
  if (!Array.isArray(entrada)) return [];
  return entrada.slice(0, MAX_ANCLAJES).flatMap((ancla) => {
    if (!ancla || typeof ancla.selector !== 'string' || ancla.selector.length > 500) return [];
    const shadow = Array.isArray(ancla.shadow)
      ? ancla.shadow.slice(0, 5).filter((s) => typeof s === 'string' && s.length <= 500)
      : [];
    return [{
      selector: ancla.selector,
      shadow,
      etiqueta: String(ancla.etiqueta ?? '').slice(0, 120),
      moneda: monedaValida(ancla.moneda),
    }];
  });
}

function nuevaTienda(url, anclajes) {
  return {
    id: crypto.randomUUID(),
    url,
    host: anHost(url),
    anclajes: sanearAnclajes(anclajes),
    serie: [],
    pendiente: null,
    ultimo: null,
    estado: 'pendiente',
    motivo: '',
  };
}

// ---------- Permisos y robots.txt ----------

async function tienePermiso(url) {
  return chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
}

function patronARegex(patron) {
  const fin = patron.endsWith('$');
  const cuerpo = (fin ? patron.slice(0, -1) : patron)
    .split('*')
    .map((parte) => parte.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + cuerpo + (fin ? '$' : ''));
}

// Reglas aplicables: el grupo "PriceSignal" si existe; si no, el grupo "*".
function reglasDeRobots(texto) {
  const grupos = [];
  let grupoActual = null;
  for (const linea of texto.split(/\r?\n/)) {
    const sinComentario = linea.split('#')[0].trim();
    const separador = sinComentario.indexOf(':');
    if (separador < 0) continue;
    const campo = sinComentario.slice(0, separador).trim().toLowerCase();
    const valor = sinComentario.slice(separador + 1).trim();
    if (campo === 'user-agent') {
      if (!grupoActual || grupoActual.reglas.length) {
        grupoActual = { agentes: [], reglas: [] };
        grupos.push(grupoActual);
      }
      grupoActual.agentes.push(valor.toLowerCase());
    } else if ((campo === 'allow' || campo === 'disallow') && grupoActual && valor) {
      grupoActual.reglas.push({ permite: campo === 'allow', patron: valor });
    }
  }
  const propios = grupos.filter((g) => g.agentes.includes('pricesignal'));
  const generales = grupos.filter((g) => g.agentes.includes('*'));
  return (propios.length ? propios : generales).flatMap((g) => g.reglas);
}

// Gana la regla más larga; ante empate, Allow.
function rutaPermitida(reglas, ruta) {
  let mejor = null;
  for (const regla of reglas) {
    if (!patronARegex(regla.patron).test(ruta)) continue;
    const largo = regla.patron.length;
    if (!mejor || largo > mejor.largo || (largo === mejor.largo && regla.permite)) {
      mejor = { permite: regla.permite, largo };
    }
  }
  return !mejor || mejor.permite;
}

// 404/410 = permitido. Otros errores (403, 5xx, red) = no se lee, igual que el bot de GitHub Actions.
async function permitidoPorRobots(url) {
  const destino = new URL(url);
  let entrada = cacheRobots.get(destino.origin);
  const vigencia = entrada?.reglas === null ? ROBOTS_ERROR_TTL_MS : ROBOTS_TTL_MS;
  if (!entrada || ahora() - entrada.t > vigencia) {
    let reglas;
    try {
      const respuesta = await fetch(`${destino.origin}/robots.txt`, {
        redirect: 'follow',
        credentials: 'omit',
        signal: AbortSignal.timeout(TIMEOUT_RED_MS),
      });
      if (respuesta.status === 404 || respuesta.status === 410) reglas = [];
      else if (!respuesta.ok) reglas = null;
      else reglas = reglasDeRobots(await respuesta.text());
    } catch {
      reglas = null;
    }
    entrada = { t: ahora(), reglas };
    cacheRobots.set(destino.origin, entrada);
  }
  if (entrada.reglas === null) return false;
  return rutaPermitida(entrada.reglas, destino.pathname + destino.search);
}

// ---------- Descarga ----------

async function descargar(url) {
  const respuesta = await fetch(url, {
    redirect: 'follow',
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_RED_MS),
  });
  // cf-mitigated indica desafío de Cloudflare aunque la respuesta sea 200: no se lee ni se reintenta.
  const cloudflare = respuesta.headers.get('cf-mitigated');
  if (cloudflare || [401, 403, 429, 503].includes(respuesta.status)) {
    const motivo = cloudflare ? 'La tienda pidió verificación (desafío).' : `La tienda respondió ${respuesta.status}; no se reintenta.`;
    return { bloqueado: true, motivo };
  }
  if (!respuesta.ok) return { error: true, motivo: `La página respondió ${respuesta.status}.` };
  // Algunas tiendas (p. ej. Mercado Libre) redirigen a un muro de inicio de sesión o CAPTCHA.
  // Se marca 'muro' para que, si la lectura en ventana del navegador tampoco da precio, quede como bloqueado.
  const muro = respuesta.redirected && /\/captcha\/|\/account-verification|\/login(?:[/?#]|$)/i.test(respuesta.url);
  return { html: (await respuesta.text()).slice(0, MAX_HTML), muro };
}

async function descargarConReintento(url) {
  let resultado = { error: true, motivo: 'No se pudo conectar con la tienda.' };
  for (let intento = 0; intento < 2; intento++) {
    try {
      resultado = await descargar(url);
      if (!resultado.error) return resultado;
    } catch {
      resultado = { error: true, motivo: 'No se pudo conectar con la tienda.' };
    }
    if (intento === 0) await pausa(3000);
  }
  return resultado;
}

// ---------- Lectura: documento offscreen y ventana minimizada ----------

async function asegurarOffscreen() {
  const existentes = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existentes.length === 0) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER'],
      justification: 'Leer el precio del HTML descargado de la tienda sin abrir una pestaña.',
    });
  }
}

async function cerrarOffscreen() {
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    // Ya estaba cerrado.
  }
}

async function parsearHtml(html, tienda, moneda) {
  await asegurarOffscreen();
  try {
    const respuesta = await chrome.runtime.sendMessage({
      tipo: 'offscreen-parsear',
      html,
      anclajes: tienda.anclajes,
      moneda,
    });
    return respuesta ?? { ok: false, motivo: 'El lector no respondió.' };
  } finally {
    await cerrarOffscreen();
  }
}

function esperarCarga(tabId, limiteMs = 20000) {
  return new Promise((resolver) => {
    let temporizador = null;
    const terminar = (listo) => {
      clearTimeout(temporizador);
      chrome.tabs.onUpdated.removeListener(oyente);
      resolver(listo);
    };
    const oyente = (id, cambio) => {
      if (id === tabId && cambio.status === 'complete') terminar(true);
    };
    temporizador = setTimeout(() => terminar(false), limiteMs);
    chrome.tabs.onUpdated.addListener(oyente);
    chrome.tabs.get(tabId)
      .then((pestana) => { if (pestana.status === 'complete') terminar(true); })
      .catch(() => terminar(false));
  });
}

// Solo se usa si el HTML estático no trae precio: la página puede pintarlo con JavaScript.
async function leerEnVentana(tienda, moneda) {
  let ventana = null;
  try {
    ventana = await chrome.windows.create({ url: tienda.url, state: 'minimized', focused: false, type: 'normal' });
    const tabId = ventana.tabs?.[0]?.id;
    if (tabId === undefined) return { ok: false, motivo: 'No se pudo abrir la página.' };
    await esperarCarga(tabId);
    await pausa(2000);
    return await extraerEnPestana(tabId, tienda, moneda);
  } catch {
    return { ok: false, motivo: 'No se pudo leer la página en el navegador.' };
  } finally {
    if (ventana?.id !== undefined) chrome.windows.remove(ventana.id).catch(() => {});
  }
}

// Lee el precio del documento que ya está abierto en una pestaña (con la sesión del propio navegador).
async function extraerEnPestana(tabId, tienda, moneda) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['parser.js'] });
  const [inyeccion] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (anclajes, monedaPorDefecto) => globalThis.PPParser.extraerPrecio(document, {
      anclajes,
      moneda: monedaPorDefecto,
    }),
    args: [tienda.anclajes, moneda],
  });
  return inyeccion?.result ?? { ok: false, motivo: 'La página no devolvió lectura.' };
}

// Pestaña activa del usuario: se lee solo cuando él pulsa "Leer pestaña abierta".
async function leerPestanaActiva(id) {
  const [pestana] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!pestana?.url || !/^https?:/.test(pestana.url)) return { ok: false, motivo: 'La pestaña activa no es una página web.' };
  const productos = await leerProductos();
  const producto = productos.find((p) => p.id === id);
  if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
  // Solo la página exacta de una tienda del producto: otra página del mismo sitio podría ser otro producto.
  const url = new URL(pestana.url);
  const tienda = producto.tiendas.find((x) => {
    const destino = new URL(x.url);
    return destino.origin === url.origin && destino.pathname === url.pathname;
  });
  if (!tienda) return { ok: false, motivo: 'Esta pestaña no es la página exacta de una tienda de este producto.' };
  return revisarProducto(id, { tiendaId: tienda.id, tabId: pestana.id });
}

// Al abrir la página exacta de una tienda seguida, se lee sola (como mucho una vez cada 30 min),
// solo con fuentes confiables: JSON-LD, microdatos, OpenGraph o un selector que tú guardaste.
async function leerPaginaVista(url, tabId) {
  if (!url || tabId === undefined || !/^https:/.test(url)) return { ok: true, leida: false, motivo: 'no aplica' };
  const ajustes = await leerAjustes();
  if (ajustes.leerPaginasVistas === false) return { ok: true, leida: false, motivo: 'desactivado' };
  const destino = new URL(url);
  const productos = await leerProductos();
  for (const producto of productos) {
    const tienda = producto.tiendas.find((x) => {
      const u = new URL(x.url);
      return u.origin === destino.origin && u.pathname === destino.pathname;
    });
    if (!tienda) continue;
    if (tienda.ultimaLecturaVista && ahora() - tienda.ultimaLecturaVista < INTERVALO_LECTURA_VISTA_MS) {
      return { ok: true, leida: false, motivo: 'leída hace poco' };
    }
    if (!(await tienePermiso(url))) return { ok: true, leida: false, motivo: 'sin permiso' };
    tienda.ultimaLecturaVista = ahora();
    await guardarProductos(productos);
    const resultado = await revisarProducto(producto.id, { tiendaId: tienda.id, tabId, soloConfiables: true });
    return { ok: resultado.ok, leida: true };
  }
  return { ok: true, leida: false, motivo: 'no es una tienda seguida' };
}

// ---------- Aplicar una lectura al historial ----------

function aplicarLectura(producto, tienda, lectura, t) {
  if (!lectura.ok) {
    tienda.estado = lectura.bloqueado ? 'bloqueado' : 'sin precio';
    tienda.motivo = lectura.motivo ?? 'No se encontró un precio.';
    return;
  }
  const { precio } = lectura;
  // Un precio que no aparece en el texto visible no se guarda: podría ser de otro producto o una cuota.
  if (!lectura.validado) {
    tienda.estado = 'sin verificar';
    tienda.motivo = 'El precio no aparece en el texto visible de la página; no se guarda.';
    return;
  }
  if (producto.moneda && precio.moneda && precio.moneda !== producto.moneda) {
    tienda.estado = 'moneda distinta';
    tienda.motivo = `Esta tienda cobra en ${precio.moneda}, no en ${producto.moneda}.`;
    return;
  }
  if (!producto.moneda && precio.moneda) producto.moneda = precio.moneda;
  resolverMontosPendientes(producto);
  if (!cumpleKeywords(lectura.datos?.nombre ?? '', producto)) {
    tienda.estado = 'sin coincidencia';
    tienda.motivo = 'El nombre de la página no cumple las palabras clave del producto.';
    return;
  }
  if (!producto.identificador && lectura.datos?.identificador) producto.identificador = lectura.datos.identificador;

  const decision = M.evaluarLectura(tienda.serie, precio.minor, tienda.pendiente);
  if (decision.accion === 'por_verificar') {
    tienda.pendiente = decision.pendiente;
    tienda.estado = 'por verificar';
    tienda.motivo = 'Cambio muy grande: se confirma en la siguiente revisión.';
    return;
  }
  tienda.pendiente = null;
  tienda.serie = M.recortarHistorial(M.agregarLectura(tienda.serie, t, precio.minor), t, DIAS_HISTORIAL);
  tienda.ultimo = {
    minor: precio.minor,
    disponible: lectura.disponible ?? null,
    validado: lectura.validado === true,
    nivel: lectura.nivel,
    t,
  };
  tienda.estado = 'ok';
  tienda.motivo = '';
  if (!producto.nombre && lectura.datos?.nombre) producto.nombre = lectura.datos.nombre;
}

async function revisarTienda(producto, tienda, t, ajustes, pestana = null) {
  tienda.host = anHost(tienda.url);
  try {
    if (!(await tienePermiso(tienda.url))) {
      tienda.estado = 'sin permiso';
      tienda.motivo = `Falta permiso para leer ${tienda.host}.`;
      return null;
    }
    if (!(await permitidoPorRobots(tienda.url))) {
      tienda.estado = 'bloqueado';
      tienda.motivo = 'robots.txt no permite leer esta página.';
      return null;
    }
    if (pestana) {
      const lectura = await extraerEnPestana(pestana.tabId, tienda, producto.moneda);
      // En lectura automática, una lectura sin fuente confiable no cambia el estado de la tienda.
      if (pestana.soloConfiables && !NIVELES_CONFIABLES.has(lectura.nivel)) return null;
      aplicarLectura(producto, tienda, lectura, t);
      return lectura.ok ? lectura.datos?.imagen || null : null;
    }
    const descarga = await descargarConReintento(tienda.url);
    if (descarga.bloqueado) {
      tienda.estado = 'bloqueado';
      tienda.motivo = descarga.motivo;
      return null;
    }
    if (descarga.error) {
      tienda.estado = 'error';
      tienda.motivo = descarga.motivo;
      return null;
    }
    let lectura = await parsearHtml(descarga.html, tienda, producto.moneda);
    if ((!lectura.ok || !lectura.validado) && !lectura.bloqueado && ajustes.escalarJs) lectura = await leerEnVentana(tienda, producto.moneda);
    if (!lectura.ok && descarga.muro) {
      lectura = { ok: false, bloqueado: true, motivo: 'La tienda pidió iniciar sesión o verificación; sin eso no muestra el precio.' };
    }
    aplicarLectura(producto, tienda, lectura, t);
    return lectura.ok ? lectura.datos?.imagen || null : null;
  } catch {
    tienda.estado = 'error';
    tienda.motivo = 'Error inesperado al leer la página.';
    return null;
  }
}

// ---------- Métricas de producto y alertas ----------

// La tienda con el precio vigente más bajo (sin contar agotados).
function precioMasBajo(producto) {
  let mejor = null;
  for (const tienda of producto.tiendas) {
    if (tienda.ultimo?.minor > 0 && (!mejor || tienda.ultimo.minor < mejor.ultimo.minor)) mejor = tienda;
  }
  return mejor;
}

function minimoHistorico(producto) {
  const valores = producto.tiendas.flatMap((t) => t.serie.map(([, p]) => p)).filter((p) => p > 0);
  return valores.length ? Math.min(...valores) : null;
}

function rearmeEfectivo(producto, ajustes) {
  return producto.rearme === undefined || producto.rearme === -1 ? ajustes.rearme : producto.rearme;
}

function urlMasBarata(producto) {
  return (precioMasBajo(producto) ?? producto.tiendas[0]).url;
}

// Devuelve las alertas que deben enviarse ahora. Actualiza producto.activos y producto.ultimoAviso.
function evaluarAlertas(producto, antes, ajustes) {
  const mejor = precioMasBajo(producto);
  const actual = mejor?.ultimo.minor ?? null;
  const moneda = producto.moneda;
  const nombre = producto.nombre || producto.tiendas[0].host;
  const umbral = producto.umbralCaida ?? ajustes.umbralCaida;
  const pct = antes.actual && actual !== null ? Math.round(((antes.actual - actual) / antes.actual) * 100) : 0;

  const estabaObjetivo = producto.activos?.objetivo === true;
  const objetivoActivo = producto.objetivo != null && actual !== null &&
    (estabaObjetivo ? actual <= producto.objetivo * (1 + HISTERESIS) : actual <= producto.objetivo);
  const caida = actual !== null && antes.actual !== null && antes.actual > 0 && pct >= umbral;
  const stock = producto.tiendas.some((t) => antes.sinStockIds.has(t.id) && t.ultimo?.minor > 0);

  const candidatos = [
    {
      tipo: 'objetivo',
      activo: objetivoActivo,
      estado: true,
      titulo: 'Llegó a tu precio objetivo',
      mensaje: () => `${nombre} cuesta ${formatear(actual, moneda)}, por debajo de tu objetivo de ${formatear(producto.objetivo, moneda)}.`,
    },
    {
      tipo: 'nuevo-minimo',
      activo: actual !== null && antes.minimo !== null && actual < antes.minimo,
      estado: true,
      titulo: 'Nuevo precio mínimo',
      mensaje: () => `${nombre} bajó a ${formatear(actual, moneda)}, el precio más bajo registrado.`,
    },
    {
      tipo: 'caida',
      activo: caida,
      estado: false,
      titulo: `Bajó ${pct}%`,
      mensaje: () => `${nombre} bajó de ${formatear(antes.actual, moneda)} a ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'cambio',
      activo: ajustes.avisoCualquierCambio === true && actual !== null && antes.actual !== null && actual !== antes.actual,
      estado: false,
      titulo: 'El precio cambió',
      mensaje: () => `${nombre} pasó de ${formatear(antes.actual, moneda)} a ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'stock',
      activo: stock,
      estado: false,
      titulo: 'Volvió al stock',
      mensaje: () => `${nombre} vuelve a estar disponible: ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'imagen',
      activo: antes.imagenCambio === true,
      estado: false,
      titulo: 'Cambió la imagen del producto',
      mensaje: () => `Revisa que ${nombre} siga siendo el mismo producto.`,
    },
  ];

  producto.activos = producto.activos ?? {};
  producto.ultimoAviso = producto.ultimoAviso ?? {};
  const rearme = rearmeEfectivo(producto, ajustes);
  const emitir = [];
  for (const c of candidatos) {
    const estabaActivo = producto.activos[c.tipo] === true;
    producto.activos[c.tipo] = c.activo;
    if (!c.activo) continue;
    // Los eventos (caída, stock, imagen) ocurren en una sola lectura. Los estados (objetivo, mínimo) avisan al
    // entrar; con rearme > 0 vuelven a avisar cada X minutos mientras siguen activos.
    const previo = producto.ultimoAviso[c.tipo];
    const repetir = c.estado && rearme > 0 && previo && ahora() - previo.t >= rearme * MS_MIN;
    if (c.estado && estabaActivo && !repetir) continue;
    producto.ultimoAviso[c.tipo] = { t: ahora(), precio: actual };
    emitir.push(c);
  }
  return emitir;
}

async function emitirAlertas(producto, alertas, ajustes) {
  if (alertas.length === 0) return;
  const url = urlMasBarata(producto);
  const { notifUrls = {} } = await chrome.storage.session.get('notifUrls');
  let ofertas = 0;
  alertas.forEach((alerta, indice) => {
    const id = `ps-${producto.id}-${alerta.tipo}-${ahora()}-${indice}`;
    notifUrls[id] = url;
    chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon.png'),
      title: alerta.titulo,
      message: alerta.mensaje(),
    }).catch(() => {});
    if (TIPOS_OFERTA.has(alerta.tipo)) ofertas++;
  });
  const claves = Object.keys(notifUrls);
  for (const clave of claves.slice(0, Math.max(0, claves.length - 50))) delete notifUrls[clave];
  await chrome.storage.session.set({ notifUrls });
  if (ofertas > 0) {
    const { ofertas: previas = 0 } = await chrome.storage.session.get('ofertas');
    await chrome.storage.session.set({ ofertas: previas + ofertas });
    await actualizarInsignia();
  }
}

// Una sola insignia: ofertas sin revisar más sugerencias de productos al navegar.
async function actualizarInsignia() {
  const { ofertas = 0 } = await chrome.storage.session.get('ofertas');
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const total = ofertas + sugerencias.length;
  await chrome.action.setBadgeText({ text: total > 0 ? String(total) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1f7a4d' });
}

function programarSiguiente(producto, ajustes, t) {
  const base = acotar(producto.intervaloMin ?? ajustes.intervaloMin, INTERVALO.min, INTERVALO.max);
  producto.proximaRevision = t + base * MS_MIN * (1 + Math.random() * 0.1);
}

// ---------- Revisión de un producto ----------

// pestana (opcional): { tiendaId, tabId } => solo esa tienda se lee desde la pestaña abierta.
async function revisarProducto(id, pestana = null) {
  const productos = await leerProductos();
  const indice = productos.findIndex((p) => p.id === id);
  if (indice < 0) return { ok: false, motivo: 'Producto no encontrado.' };
  const producto = productos[indice];
  const ajustes = await leerAjustes();
  const t = ahora();

  const masBaratoAntes = precioMasBajo(producto);
  const antes = {
    minimo: minimoHistorico(producto),
    actual: masBaratoAntes?.ultimo.minor ?? null,
    sinStockIds: new Set(producto.tiendas.filter((x) => x.ultimo?.minor === -1).map((x) => x.id)),
    imagenCambio: false,
  };

  let imagenPrincipal = null;
  for (const [i, tienda] of producto.tiendas.entries()) {
    if (pestana && tienda.id !== pestana.tiendaId) continue;
    const imagen = await revisarTienda(producto, tienda, t, ajustes, pestana);
    if (i === 0) imagenPrincipal = imagen;
  }
  antes.imagenCambio = !!(imagenPrincipal && producto.imagen && imagenPrincipal !== producto.imagen);
  if (imagenPrincipal && (!producto.imagen || antes.imagenCambio)) producto.imagen = imagenPrincipal;

  const despues = precioMasBajo(producto)?.ultimo.minor ?? null;
  if (despues !== null && antes.actual !== null && despues !== antes.actual) {
    producto.cambio = { tipo: despues < antes.actual ? 'bajo' : 'subio', t };
    producto.visto = false;
  }
  const alertas = evaluarAlertas(producto, antes, ajustes);
  programarSiguiente(producto, ajustes, t);
  producto.actualizado = t;
  productos[indice] = producto;
  await guardarProductos(productos);
  await emitirAlertas(producto, alertas, ajustes);
  return { ok: true, producto };
}

async function revisarVencidos() {
  const ahoraMs = ahora();
  const vencidos = (await leerProductos())
    .filter((p) => (p.proximaRevision ?? 0) <= ahoraMs)
    .sort((a, b) => (a.proximaRevision ?? 0) - (b.proximaRevision ?? 0))
    .slice(0, LOTE_VENCIDOS);
  for (const producto of vencidos) await revisarProducto(producto.id);
}

// ---------- Operaciones de productos ----------

async function agregarProducto(datos) {
  if (!esHttps(datos.url)) return { ok: false, motivo: 'La dirección debe empezar con https://' };
  const moneda = monedaValida(datos.moneda);
  return enCola(async () => {
    const productos = await leerProductos();
    const existente = productos.find((p) => p.tiendas.some((t) => t.url === datos.url));
    if (existente) return { ok: true, id: existente.id, duplicado: true };
    if (productos.length >= MAX_PRODUCTOS) {
      return { ok: false, motivo: `Puedes seguir hasta ${MAX_PRODUCTOS} productos.` };
    }
    const id = crypto.randomUUID();
    productos.push({
      id,
      nombre: String(datos.nombre ?? '').slice(0, 200),
      imagen: '',
      moneda,
      objetivo: moneda ? objetivoAMinor(datos.objetivo, moneda) : null,
      intervaloMin: datos.intervaloMin ? acotar(numero(datos.intervaloMin, INTERVALO.defecto), INTERVALO.min, INTERVALO.max) : null,
      umbralCaida: null,
      rearme: -1,
      tiendas: [nuevaTienda(datos.url, datos.anclajes)],
      envio: 0,
      impuestos: 0,
      tags: [],
      kwOblig: [],
      kwExcl: [],
      identificador: '',
      orden: productos.length,
      visto: true,
      cambio: null,
      ...sanearCampos(datos),
      montosPendientes: moneda ? undefined : montosDe(datos),
      activos: {},
      ultimoAviso: {},
      proximaRevision: 0,
      actualizado: null,
      creado: ahora(),
    });
    await guardarProductos(productos);
    return { ok: true, id };
  });
}

async function agregarTienda(id, url, anclajes) {
  if (!esHttps(url)) return { ok: false, motivo: 'La dirección debe empezar con https://' };
  return enCola(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    if (producto.tiendas.some((t) => t.url === url)) return { ok: true, duplicado: true };
    if (producto.tiendas.length >= MAX_TIENDAS) return { ok: false, motivo: `Un producto admite hasta ${MAX_TIENDAS} tiendas.` };
    producto.tiendas.push(nuevaTienda(url, anclajes));
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function fijarObjetivo(id, valor) {
  return enCola(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    producto.objetivo = objetivoAMinor(valor, producto.moneda);
    producto.activos = {};
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function eliminarProducto(id) {
  return enCola(async () => {
    const productos = (await leerProductos()).filter((p) => p.id !== id);
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function guardarAjustes(cambios = {}) {
  const limpios = {};
  if ('rearme' in cambios) limpios.rearme = acotar(Math.round(numero(cambios.rearme, 0)), 0, 10080);
  if ('umbralCaida' in cambios) limpios.umbralCaida = acotar(numero(cambios.umbralCaida, 15), 1, 90);
  if ('intervaloMin' in cambios) limpios.intervaloMin = acotar(numero(cambios.intervaloMin, INTERVALO.defecto), INTERVALO.min, INTERVALO.max);
  if ('escalarJs' in cambios) limpios.escalarJs = cambios.escalarJs === true;
  if ('sugerir' in cambios) limpios.sugerir = cambios.sugerir !== false;
  if ('leerPaginasVistas' in cambios) limpios.leerPaginasVistas = cambios.leerPaginasVistas !== false;
  if ('monedaDestino' in cambios) {
    const valor = String(cambios.monedaDestino ?? '').toUpperCase();
    limpios.monedaDestino = /^[A-Z]{3}$/.test(valor) ? valor : 'original';
  }
  if ('avisoCualquierCambio' in cambios) limpios.avisoCualquierCambio = cambios.avisoCualquierCambio === true;
  await chrome.storage.local.set(limpios);
  return { ok: true, ajustes: await leerAjustes() };
}

// ---------- Tasas de cambio ----------

// Devuelve las tasas (base USD). Usa la caché si tiene menos de 24 horas; si no hay red, usa la última que tenga.
async function obtenerTasas() {
  const { tasas } = await chrome.storage.local.get('tasas');
  const ahoraMs = ahora();
  const vigentes = tasas?.base === BASE_TASAS && tasas.valores && ahoraMs - tasas.fecha < MS_DIA_TASAS;
  if (vigentes) return { ok: true, base: tasas.base, valores: tasas.valores, fecha: tasas.fecha, desactualizadas: false };
  try {
    const respuesta = await fetch(URL_TASAS, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_RED_MS) });
    if (!respuesta.ok) throw new Error(String(respuesta.status));
    const datos = await respuesta.json();
    if (datos?.result !== 'success' || !datos.rates || typeof datos.rates !== 'object') throw new Error('formato');
    const nuevas = { base: BASE_TASAS, fecha: ahoraMs, valores: datos.rates };
    await chrome.storage.local.set({ tasas: nuevas });
    return { ok: true, base: nuevas.base, valores: nuevas.valores, fecha: nuevas.fecha, desactualizadas: false };
  } catch {
    if (tasas?.base === BASE_TASAS && tasas.valores) {
      return { ok: true, base: tasas.base, valores: tasas.valores, fecha: tasas.fecha, desactualizadas: true };
    }
    return { ok: false, motivo: 'No se pudieron descargar las tasas de cambio.' };
  }
}

async function metricasDe(id) {
  const producto = (await leerProductos()).find((p) => p.id === id);
  if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
  const t = ahora();
  return {
    ok: true,
    moneda: producto.moneda ?? 'MXN',
    objetivo: producto.objetivo ?? null,
    envio: producto.envio ?? 0,
    impuestos: producto.impuestos ?? 0,
    tiendas: producto.tiendas.map((tienda) => ({
      id: tienda.id,
      host: tienda.host,
      estado: tienda.estado,
      motivo: tienda.motivo,
      ultimo: tienda.ultimo,
      serie: tienda.serie,
      metricas: M.estadisticas(tienda.serie, t, {
        objetivo: producto.objetivo,
        envio: producto.envio ?? 0,
        impuestos: producto.impuestos ?? 0,
      }),
    })),
  };
}

async function csvDe(id, tiendaId) {
  const producto = (await leerProductos()).find((p) => p.id === id);
  const tienda = producto?.tiendas.find((t) => t.id === tiendaId);
  if (!tienda) return { ok: false, motivo: 'Tienda no encontrada.' };
  return { ok: true, csv: M.exportarCsv(tienda.serie, decimalesDe(producto.moneda)) };
}

// ---------- Importes pendientes de moneda ----------
// Si la moneda aún no se conoce (antes de la primera lectura), los importes se guardan en unidades mayores y se
// convierten cuando llega la moneda. Así CLP/JPY (sin decimales) no quedan multiplicados por 100.

function montosDe(datos) {
  const montos = {};
  for (const clave of ['objetivo', 'envio', 'impuestos']) {
    const valor = numero(datos[clave], NaN);
    if (Number.isFinite(valor) && valor >= 0) montos[clave] = valor;
  }
  return Object.keys(montos).length ? montos : undefined;
}

function asignarMontos(producto, cambios) {
  const claves = ['objetivo', 'envio', 'impuestos'].filter((c) => c in cambios);
  if (claves.length === 0) return;
  if (!producto.moneda) {
    producto.montosPendientes = {
      ...(producto.montosPendientes ?? {}),
      ...Object.fromEntries(claves.map((c) => [c, cambios[c]])),
    };
    return;
  }
  if (claves.includes('objetivo')) {
    producto.objetivo = aMinor(cambios.objetivo, producto.moneda);
    producto.activos = {};
  }
  if (claves.includes('envio')) producto.envio = aMinor(cambios.envio, producto.moneda, true) ?? 0;
  if (claves.includes('impuestos')) producto.impuestos = aMinor(cambios.impuestos, producto.moneda, true) ?? 0;
}

function resolverMontosPendientes(producto) {
  if (!producto.moneda || !producto.montosPendientes) return;
  const pendientes = producto.montosPendientes;
  delete producto.montosPendientes;
  asignarMontos(producto, pendientes);
}

// ---------- Edición, orden, fusión e importación ----------

async function coincidenciaDe(producto) {
  if (!producto?.identificador) return null;
  const otro = (await leerProductos()).find((p) => p.id !== producto.id && p.identificador === producto.identificador);
  return otro ? { id: otro.id, nombre: otro.nombre || otro.tiendas[0].host } : null;
}

// ---------- Detección al navegar (content script detector.js) ----------

const SUGERENCIAS_MAX = 20;

function palabrasDe(texto) {
  return new Set(normalizarTexto(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 2));
}

// Similitud de Jaccard entre dos nombres (0 a 1).
function similitudNombres(a, b) {
  const pa = palabrasDe(a);
  const pb = palabrasDe(b);
  if (!pa.size || !pb.size) return 0;
  let comunes = 0;
  for (const p of pa) if (pb.has(p)) comunes++;
  return comunes / (pa.size + pb.size - comunes);
}

// Guarda una sugerencia solo si la página coincide con un producto que ya sigues.
async function registrarDeteccion(datos) {
  if (!esHttps(datos.url) || !datos.precio) return { ok: false, motivo: 'no es una página https de producto' };
  const ajustes = await leerAjustes();
  if (ajustes.sugerir === false) return { ok: true, sugerida: false, motivo: 'desactivado' };
  const productos = await leerProductos();
  if (productos.some((p) => p.tiendas.some((t) => t.url === datos.url))) {
    return { ok: true, sugerida: false, motivo: 'ya seguido' };
  }
  const candidato = productos.find((p) =>
    (datos.identificador && p.identificador === datos.identificador) ||
    (datos.nombre && p.nombre && similitudNombres(datos.nombre, p.nombre) >= 0.6));
  if (!candidato) return { ok: true, sugerida: false };

  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const lista = [
    { url: datos.url, nombre: datos.nombre, precio: datos.precio, productoId: candidato.id,
      productoNombre: candidato.nombre || candidato.tiendas[0].host, t: ahora() },
    ...sugerencias.filter((s) => s.url !== datos.url),
  ].slice(0, SUGERENCIAS_MAX);
  await chrome.storage.session.set({ sugerencias: lista });
  await actualizarInsignia();
  return { ok: true, sugerida: true };
}

async function editarProducto(id, cambios) {
  return enCola(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    Object.assign(producto, sanearCampos(cambios));
    asignarMontos(producto, cambios);
    if ('intervaloMin' in cambios) {
      producto.intervaloMin = cambios.intervaloMin
        ? acotar(numero(cambios.intervaloMin, INTERVALO.defecto), INTERVALO.min, INTERVALO.max)
        : null;
    }
    if ('umbralCaida' in cambios) {
      producto.umbralCaida = cambios.umbralCaida === null || cambios.umbralCaida === ''
        ? null
        : acotar(numero(cambios.umbralCaida, 15), 1, 90);
    }
    if ('rearme' in cambios) {
      producto.rearme = cambios.rearme === null || cambios.rearme === -1
        ? -1
        : acotar(Math.round(numero(cambios.rearme, 0)), 0, 10080);
    }
    await guardarProductos(productos);
    return { ok: true, producto };
  });
}

async function ordenarProductos(ids) {
  return enCola(async () => {
    const productos = await leerProductos();
    ids.forEach((id, indice) => {
      const producto = productos.find((p) => p.id === id);
      if (producto) producto.orden = indice;
    });
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function marcarVisto(id) {
  return enCola(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    producto.visto = true;
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function eliminarTienda(id, tiendaId) {
  return enCola(async () => {
    let productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    producto.tiendas = producto.tiendas.filter((t) => t.id !== tiendaId);
    const eliminado = producto.tiendas.length === 0;
    if (eliminado) productos = productos.filter((p) => p.id !== id);
    await guardarProductos(productos);
    return { ok: true, eliminado };
  });
}

// Mueve las tiendas del producto origen al destino (sin repetir URLs) y borra el origen.
async function fusionarProductos(origen, destino) {
  if (!origen || !destino || origen === destino) return { ok: false, motivo: 'Elige dos productos distintos.' };
  return enCola(async () => {
    let productos = await leerProductos();
    const o = productos.find((p) => p.id === origen);
    const d = productos.find((p) => p.id === destino);
    if (!o || !d) return { ok: false, motivo: 'Producto no encontrado.' };
    const urls = new Set(d.tiendas.map((t) => t.url));
    const libres = MAX_TIENDAS - d.tiendas.length;
    d.tiendas.push(...o.tiendas.filter((t) => !urls.has(t.url)).slice(0, Math.max(0, libres)));
    d.nombre = d.nombre || o.nombre;
    d.imagen = d.imagen || o.imagen;
    d.identificador = d.identificador || o.identificador;
    productos = productos.filter((p) => p.id !== origen);
    await guardarProductos(productos);
    return { ok: true, id: destino };
  });
}

// Respaldo con valores en unidades mínimas (formato 3). No trae historial: el bot y la extensión lo vuelven a leer.
async function importarProductos(lista) {
  if (!Array.isArray(lista)) return { ok: false, motivo: 'El respaldo no tiene productos.' };
  return enCola(async () => {
    const productos = await leerProductos();
    const urlsExistentes = new Set(productos.flatMap((p) => p.tiendas.map((t) => t.url)));
    let importados = 0;
    let omitidos = 0;
    for (const dato of lista) {
      const tiendas = Array.isArray(dato?.tiendas)
        ? dato.tiendas.filter((t) => esHttps(t?.url) && !urlsExistentes.has(t.url))
        : [];
      if (tiendas.length === 0 || productos.length >= MAX_PRODUCTOS) {
        omitidos++;
        continue;
      }
      tiendas.forEach((t) => urlsExistentes.add(t.url));
      const moneda = monedaValida(dato.moneda);
      productos.push({
        id: crypto.randomUUID(),
        nombre: String(dato.nombre ?? '').slice(0, 200),
        imagen: esHttps(dato.imagen) ? dato.imagen : '',
        moneda,
        objetivo: entero(dato.objetivo, 1),
        envio: entero(dato.envio, 0) ?? 0,
        impuestos: entero(dato.impuestos, 0) ?? 0,
        tags: listaDeTextos(dato.tags),
        kwOblig: listaDeTextos(dato.kwOblig),
        kwExcl: listaDeTextos(dato.kwExcl),
        identificador: String(dato.identificador ?? '').slice(0, 64),
        intervaloMin: null,
        umbralCaida: null,
        rearme: -1,
        orden: productos.length,
        visto: true,
        cambio: null,
        tiendas: tiendas.slice(0, MAX_TIENDAS).map((t) => nuevaTienda(t.url, t.anclajes)),
        activos: {},
        ultimoAviso: {},
        proximaRevision: 0,
        actualizado: null,
        creado: ahora(),
      });
      importados++;
    }
    await guardarProductos(productos);
    return { ok: true, importados, omitidos };
  });
}

// ---------- Captura visual (content.js) ----------

async function iniciarCaptura() {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!pestana?.id) return { ok: false, motivo: 'No hay una pestaña activa.' };
  if (pestana.url && !esHttps(pestana.url)) return { ok: false, motivo: 'Solo se pueden elegir precios en páginas https.' };
  await chrome.scripting.executeScript({ target: { tabId: pestana.id }, files: ['content.js'] });
  return { ok: true };
}

// ---------- Mensajes ----------

async function manejarMensaje(mensaje, remitente) {
  switch (mensaje?.tipo) {
    case 'listar':
      return { ok: true, productos: await leerProductos(), ajustes: await leerAjustes() };
    case 'agregar': {
      const resultado = await agregarProducto(mensaje.datos ?? {});
      if (!resultado.ok) return resultado;
      const revisado = await enCola(() => revisarProducto(resultado.id));
      return { ok: true, id: resultado.id, coincidencia: await coincidenciaDe(revisado.producto) };
    }
    case 'agregar-tienda': {
      const resultado = await agregarTienda(mensaje.id, mensaje.url, mensaje.anclajes);
      if (!resultado.ok || resultado.duplicado) return resultado;
      await enCola(() => revisarProducto(mensaje.id));
      return { ok: true };
    }
    case 'revisar':
      return enCola(() => revisarProducto(mensaje.id));
    case 'leer-pestana':
      return enCola(() => leerPestanaActiva(mensaje.id));
    case 'tasas':
      return obtenerTasas();
    case 'pagina-vista':
      return enCola(() => leerPaginaVista(remitente?.tab?.url, remitente?.tab?.id));
    case 'objetivo':
      return fijarObjetivo(mensaje.id, mensaje.valor);
    case 'eliminar':
      return eliminarProducto(mensaje.id);
    case 'ajustes':
      return guardarAjustes(mensaje.cambios);
    case 'detectado':
      return registrarDeteccion(mensaje);
    case 'insignia':
      return actualizarInsignia().then(() => ({ ok: true }));
    case 'metricas':
      return metricasDe(mensaje.id);
    case 'csv':
      return csvDe(mensaje.id, mensaje.tiendaId);
    case 'marcar-vistas':
      await chrome.storage.session.set({ ofertas: 0 });
      await actualizarInsignia();
      return { ok: true };
    case 'capturas': {
      const anclajes = sanearAnclajes(mensaje.anclajes);
      if (anclajes.length === 0) return { ok: false, motivo: 'No se eligió ningún precio.' };
      await chrome.storage.session.set({
        [`captura:${remitente.tab?.id}`]: {
          url: esHttps(mensaje.url) ? mensaje.url : (remitente.tab?.url ?? ''),
          anclajes,
          t: ahora(),
        },
      });
      chrome.notifications.create(`captura-${ahora()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icon.png'),
        title: 'Precio capturado',
        message: 'Abre Price Signal para guardarlo en tu watchlist.',
      }).catch(() => {});
      return { ok: true };
    }
    case 'editar':
      return editarProducto(mensaje.id, mensaje.cambios ?? {});
    case 'ordenar':
      return ordenarProductos(mensaje.ids ?? []);
    case 'visto':
      return marcarVisto(mensaje.id);
    case 'fusionar':
      return fusionarProductos(mensaje.origen, mensaje.destino);
    case 'eliminar-tienda':
      return eliminarTienda(mensaje.id, mensaje.tiendaId);
    case 'importar':
      return importarProductos(mensaje.productos);
    case 'iniciar-captura':
      return iniciarCaptura();
    default:
      return { ok: false, motivo: 'Mensaje desconocido.' };
  }
}

// ---------- Listeners (síncronos, nivel superior) ----------

// Migración única: los ajustes que estaban en la sincronización de Chrome pasan a este equipo.
chrome.runtime.onInstalled.addListener(async () => {
  const antiguos = await chrome.storage.sync.get(null).catch(() => ({}));
  if (Object.keys(antiguos).length) {
    await chrome.storage.local.set(antiguos);
    await chrome.storage.sync.clear();
  }
  await chrome.alarms.create('latido', { periodInMinutes: 15 });
  await crearMenuContextual();
});

// Clic derecho en una página https: abre el selector de precio en esa pestaña.
async function crearMenuContextual() {
  await new Promise((resolver) => chrome.contextMenus.removeAll(resolver));
  chrome.contextMenus.create({
    id: 'seguir-precio',
    title: chrome.i18n.getMessage('menuSeguir') || 'Seguir precio / elemento',
    contexts: ['page'],
  });
}

chrome.contextMenus.onClicked.addListener(async (info, pestana) => {
  if (info.menuItemId !== 'seguir-precio' || pestana?.id === undefined) return;
  if (!esHttps(pestana.url ?? '')) return;
  await chrome.scripting.executeScript({ target: { tabId: pestana.id }, files: ['content.js'] }).catch(() => {});
});

chrome.alarms.get('latido').then((alarma) => {
  if (!alarma) chrome.alarms.create('latido', { periodInMinutes: 15 });
});

chrome.alarms.onAlarm.addListener((alarma) => {
  if (alarma.name === 'latido') enCola(revisarVencidos).catch(() => {});
});

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  manejarMensaje(mensaje, remitente)
    .then(responder)
    .catch((error) => responder({ ok: false, motivo: String(error?.message ?? error) }));
  return true;
});

chrome.notifications.onClicked.addListener(async (id) => {
  const { notifUrls = {} } = await chrome.storage.session.get('notifUrls');
  if (notifUrls[id]) await chrome.tabs.create({ url: notifUrls[id] });
  chrome.notifications.clear(id);
});

chrome.runtime.onStartup.addListener(() => {
  actualizarInsignia().catch(() => {});
});
