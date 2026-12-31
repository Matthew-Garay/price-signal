// Price Signal · background/service-worker.js
// Punto de entrada del service worker (manifest: "background" con "type": "module").
//
// Aquí vive todo lo que toca el navegador: permisos del sitio, robots.txt, descargas, documento offscreen para
// leer el HTML, ventanas minimizadas, notificaciones, insignia, alarmas y mensajes del popup. La lógica de
// negocio está en revision.js, alertas.js y cola.js; los datos, en datos/; la lectura de precios, en extraccion/.
//
// Mensajes que atiende (el popup los envía con chrome.runtime.sendMessage):
//   listar, agregar, agregar-tienda, revisar, leer-pestana, tasas, pagina-vista, objetivo, eliminar, ajustes,
//   detectado, insignia, metricas, csv, marcar-vistas, capturas, editar, ordenar, visto, fusionar,
//   eliminar-tienda, importar, iniciar-captura, canales, canales-guardar, canales-probar.

import { encolar, pausa } from './cola.js';
import { revisarProducto, revisarVencidos, objetivoAMinor, asignarMontos, normalizarTexto } from './revision.js';
import { urlMasBarata, enviarAlerta, contarOfertas, sanearCanales, probarCanal } from './alertas.js';
import {
  LIMITES, INTERVALO, leerProductos, guardarProductos, leerAjustes, guardarAjustes,
  leerTasas, guardarTasas, tasasVigentes, leerCanales, guardarCanales, BASE_TASAS,
} from '../datos/almacen.js';
import { MS_MINUTO, estadisticas } from '../datos/historial.js';
import { csvTienda, sanearListaProductos } from '../datos/exportar.js';
import { direccionLimpia, clavePagina } from '../datos/direccion.js';
import { sanearAnclajes } from '../extraccion/selector.js';
import { DECIMALES_POR_MONEDA } from '../extraccion/moneda.js';
import { sanearEntrada, productoDeEntrada } from '../extraccion/estructurados.js';
import { cargarMensajes, crearTraductor, idiomaEfectivo } from '../interfaz/textos.js';

// ---------- Constantes ----------

const TIMEOUT_RED_MS = 15000;
const MAX_HTML = 8_000_000;                     // hay fichas de producto de varios MB: cortarlas deja fuera el precio
// Esperas entre lecturas de la ventana (12 s en total): muchas tiendas piden el precio a su servidor al cargar.
const ESPERAS_VENTANA_MS = [2000, 1500, 2500, 3000, 3000];
const ROBOTS_TTL_MS = 60 * MS_MINUTO;
const ROBOTS_ERROR_TTL_MS = 5 * MS_MINUTO;     // un fallo de red en robots.txt no bloquea la tienda una hora
const INTERVALO_LECTURA_VISTA_MS = 30 * MS_MINUTO;
const SUGERENCIAS_MAX = 20;
const NOTIFICACIONES_URL_MAX = 50;
const AVISOS_FALLIDOS_MAX = 20;
const URL_TASAS = 'https://open.er-api.com/v6/latest/USD';
const NOMBRE_ALARMA = 'latido';
const PERIODO_LATIDO_MIN = 15;
const CLAVE_OFERTAS = 'ofertas';

const cacheRobots = new Map();

// ---------- Utilidades ----------

const ahora = () => Date.now();
const esHttps = (url) => {
  try {
    return typeof url === 'string' && url.length <= 2000 && new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
};
const anHost = (url) => new URL(url).host;
const numero = (valor, defecto) => (Number.isFinite(Number(valor)) && valor !== '' && valor !== null ? Number(valor) : defecto);
const acotar = (valor, minimo, maximo) => Math.min(maximo, Math.max(minimo, valor));
const monedaValida = (moneda) => (typeof moneda === 'string' && DECIMALES_POR_MONEDA[moneda] !== undefined ? moneda : null);

function listaDeTextos(entrada) {
  if (!Array.isArray(entrada)) return [];
  const limpios = entrada.map((v) => String(v ?? '').trim().slice(0, LIMITES.ETIQUETA)).filter(Boolean);
  return [...new Set(limpios)].slice(0, LIMITES.ETIQUETAS);
}

// Campos de texto editables de un producto.
function sanearCampos(cambios) {
  const limpios = {};
  if ('nombre' in cambios) limpios.nombre = String(cambios.nombre ?? '').trim().slice(0, LIMITES.TEXTO_NOMBRE);
  if ('tags' in cambios) limpios.tags = listaDeTextos(cambios.tags);
  if ('keywords_obligatorias' in cambios) limpios.kwOblig = listaDeTextos(cambios.keywords_obligatorias);
  if ('keywords_excluidas' in cambios) limpios.kwExcl = listaDeTextos(cambios.keywords_excluidas);
  return limpios;
}

function nuevaTienda(url, anclajes) {
  return {
    id: crypto.randomUUID(),
    url,
    host: anHost(url),
    anclajes: sanearAnclajes(anclajes).slice(0, LIMITES.ANCLAJES),
    serie: [],
    pendiente: null,
    ultimo: null,
    estado: 'pendiente',
    motivo: '',
  };
}

// Importes del alta cuando todavía no se conoce la moneda (se convierten después, ver revision.js).
function montosDe(datos) {
  const montos = {};
  for (const clave of ['objetivo', 'envio', 'impuestos']) {
    const valor = numero(datos[clave], NaN);
    if (Number.isFinite(valor) && valor >= 0) montos[clave] = valor;
  }
  return Object.keys(montos).length ? montos : undefined;
}

// ---------- Sesión: insignia, avisos y capturas ----------

// Una sola insignia: ofertas sin revisar más sugerencias de productos al navegar.
async function actualizarInsignia() {
  const { [CLAVE_OFERTAS]: ofertas = 0 } = await chrome.storage.session.get(CLAVE_OFERTAS);
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const total = ofertas + sugerencias.length;
  await chrome.action.setBadgeText({ text: total > 0 ? String(total) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1f7a4d' });
}

// Muestra una notificación del navegador. Si trae enlace, lo guarda para abrirlo al hacer clic.
async function notificarNavegador(aviso) {
  const id = `ps-${ahora()}-${Math.random().toString(36).slice(2, 8)}`;
  if (aviso.url) {
    const { notifUrls = {} } = await chrome.storage.session.get('notifUrls');
    notifUrls[id] = aviso.url;
    const claves = Object.keys(notifUrls);
    for (const clave of claves.slice(0, Math.max(0, claves.length - NOTIFICACIONES_URL_MAX))) delete notifUrls[clave];
    await chrome.storage.session.set({ notifUrls });
  }
  const traducir = await traductor();
  await chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icon.png'),
    title: traducir(aviso.titulo),
    message: traducir(aviso.texto),
  });
}

// Envía las alertas de una revisión: navegador y canales externos. Guarda los fallos para mostrarlos después.
async function emitir(producto, alertas) {
  const url = urlMasBarata(producto);
  const canales = (await leerCanales()) ?? {};
  const fallos = [];
  for (const alerta of alertas) {
    const resultados = await enviarAlerta({ ...alerta, url }, canales, {
      notificar: notificarNavegador,
      fetchImpl: globalThis.fetch,
    });
    for (const resultado of resultados) {
      if (!resultado.ok) fallos.push({ canal: resultado.canal, motivo: resultado.motivo, t: ahora() });
    }
  }
  if (fallos.length) {
    const { avisosFallidos = [] } = await chrome.storage.session.get('avisosFallidos');
    await chrome.storage.session.set({ avisosFallidos: [...fallos, ...avisosFallidos].slice(0, AVISOS_FALLIDOS_MAX) });
  }
  const ofertas = contarOfertas(alertas);
  if (ofertas > 0) {
    const { [CLAVE_OFERTAS]: previas = 0 } = await chrome.storage.session.get(CLAVE_OFERTAS);
    await chrome.storage.session.set({ [CLAVE_OFERTAS]: previas + ofertas });
    await actualizarInsignia();
  }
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
export function reglasDeRobots(texto) {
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
export function rutaPermitida(reglas, ruta) {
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

// RFC 9309: un 4xx significa que no hay reglas que aplicar. Con 429, 5xx o un fallo de red no se sabe qué permite la
// tienda, así que no se lee (null).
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
      if (respuesta.ok) reglas = reglasDeRobots(await respuesta.text());
      else reglas = respuesta.status < 500 && respuesta.status !== 429 ? [] : null;
    } catch {
      reglas = null;
    }
    entrada = { t: ahora(), reglas };
    cacheRobots.set(destino.origin, entrada);
  }
  if (entrada.reglas === null) return null;
  return rutaPermitida(entrada.reglas, destino.pathname + destino.search);
}

// ---------- Descarga y lectura ----------

async function descargar(url) {
  const respuesta = await fetch(url, {
    redirect: 'follow',
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_RED_MS),
  });
  // cf-mitigated indica un desafío de Cloudflare aunque la respuesta sea 200: no se lee ni se reintenta.
  const cloudflare = respuesta.headers.get('cf-mitigated');
  if (cloudflare) return { bloqueado: true, motivo: 'La tienda pidió verificación (desafío).' };
  if ([401, 429].includes(respuesta.status)) return { bloqueado: true, motivo: `La tienda respondió ${respuesta.status}; no se reintenta.` };
  // 403 y 503 suelen ser la respuesta a una petición sin navegador: la misma página se abre bien en una ventana.
  if ([403, 503].includes(respuesta.status)) return { negada: true, motivo: `La tienda respondió ${respuesta.status} y no dejó leer el precio.` };
  if (!respuesta.ok) return { error: true, motivo: `La página respondió ${respuesta.status}.` };
  // Algunas tiendas redirigen a un muro de inicio de sesión o CAPTCHA. Se marca "muro" para decidir después.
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

// Último precio conocido de la tienda, para que la cascada elija entre candidatos. El centinela de sin stock no cuenta.
function referenciaDeTienda(tienda) {
  const minor = tienda.ultimo?.minor;
  return Number.isInteger(minor) && minor >= 0 ? minor : null;
}

// Lectura de un HTML con la cascada de extraccion/cascada.js, dentro del documento offscreen.
// El documento se cierra al terminar cada lectura. opciones.conSombra: el HTML viene de una pestaña viva.
async function leerHtml(html, tienda, moneda, opciones = {}) {
  await asegurarOffscreen();
  try {
    const respuesta = await chrome.runtime.sendMessage({
      tipo: 'offscreen-parsear',
      html,
      anclajes: tienda.anclajes,
      moneda,
      referencia: referenciaDeTienda(tienda),
      conSombra: opciones.conSombra === true,
    });
    return respuesta ?? { ok: false, motivo: 'El lector no respondió.' };
  } finally {
    await cerrarOffscreen();
  }
}

// Se ejecuta dentro de la pestaña. Devuelve el HTML de la página para que la cascada lo lea en el documento offscreen:
//   - Los shadow roots abiertos se copian como <template shadowrootmode="open"> (anclajes dentro de ellos).
//   - Lo tachado por hoja de estilos se marca en el atributo style, porque la copia no tiene estilos calculados.
// Debe ser autocontenida: chrome.scripting la serializa y la ejecuta en la página.
function serializarPagina() {
  const copia = document.documentElement.cloneNode(true);
  const originales = [...document.documentElement.querySelectorAll('*')];
  const clones = [...copia.querySelectorAll('*')];
  originales.forEach((original, indice) => {
    const clon = clones[indice];
    if (getComputedStyle(original).textDecorationLine.includes('line-through')) {
      clon.setAttribute('style', `${clon.getAttribute('style') ?? ''};text-decoration-line: line-through`);
    }
    if (!original.shadowRoot) return;
    const plantilla = document.createElement('template');
    plantilla.setAttribute('shadowrootmode', 'open');
    plantilla.innerHTML = original.shadowRoot.innerHTML;
    clon.appendChild(plantilla);
  });
  const codigo = performance.getEntriesByType('navigation')[0]?.responseStatus ?? 0;
  return { html: `<!DOCTYPE html>${copia.outerHTML}`, codigo };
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

// Lectura de una pestaña que ya está abierta, con la sesión del propio navegador. La página se copia en su
// estado actual (incluido lo que pintó JavaScript) y la cascada la lee en el documento offscreen.
async function leerEnPestana(tabId, tienda, moneda) {
  const [inyeccion] = await chrome.scripting.executeScript({ target: { tabId }, func: serializarPagina });
  const { html, codigo } = inyeccion?.result ?? {};
  if (typeof html !== 'string') return { ok: false, ilegible: true, motivo: 'La página no devolvió su contenido.' };
  // En una página de error, los precios a la vista son de otros productos ("te puede interesar").
  if (codigo >= 400) return { ok: false, ilegible: true, motivo: `La página respondió ${codigo}.` };
  return leerHtml(html.slice(0, MAX_HTML), tienda, moneda, { conSombra: true });
}

// Pestañas de las ventanas de lectura abiertas por la extensión. Su propia página no debe disparar una lectura de
// vista: esa lectura se encolaba, se ejecutaba después de cerrar la ventana y dejaba la tienda en error.
const pestanasDeLectura = new Set();

// Solo se usa si la descarga falla o su HTML no trae un precio validado: la página puede pintarlo con JavaScript.
async function leerEnVentana(tienda, moneda) {
  let ventana = null;
  let tabId = null;
  try {
    ventana = await chrome.windows.create({ url: tienda.url, state: 'minimized', focused: false, type: 'normal' });
    tabId = ventana.tabs?.[0]?.id ?? null;
    if (tabId === null) return { ok: false, ilegible: true, motivo: 'No se pudo abrir la página.' };
    pestanasDeLectura.add(tabId);
    await esperarCarga(tabId);
    let lectura;
    for (const espera of ESPERAS_VENTANA_MS) {
      await pausa(espera);
      lectura = await leerEnPestana(tabId, tienda, moneda);
      if ((lectura.ok && lectura.validado) || lectura.bloqueado || lectura.ilegible) break;
    }
    return lectura;
  } catch {
    return { ok: false, ilegible: true, motivo: 'No se pudo leer la página en el navegador.' };
  } finally {
    if (tabId !== null) pestanasDeLectura.delete(tabId);
    if (ventana?.id !== undefined) chrome.windows.remove(ventana.id).catch(() => {});
  }
}

// ---------- Dependencias de la revisión ----------

const dependenciasRevision = {
  leerProductos,
  guardarProductos,
  leerAjustes,
  tienePermiso,
  permitidoPorRobots,
  descargar: descargarConReintento,
  leerHtml,
  leerEnVentana,
  leerEnPestana,
  emitir,
  ahora,
  aleatorio: Math.random,
};

function revisarEnCola(id, opciones = {}) {
  return encolar(() => revisarProducto(id, opciones, dependenciasRevision));
}


// Primera revisión de una tienda recién guardada. Si viene de una captura, el precio está a la vista en la pestaña
// donde se eligió: se lee ahí mientras siga en esa página. Pedirla otra vez falla en las tiendas que rechazan
// peticiones simples, y la tienda quedaba en error con el precio en pantalla.
async function revisarAlGuardar(id, url, tabId) {
  const pestana = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  const pagina = clavePagina(url);
  if (!pestana || clavePagina(pestana.url) !== pagina) return revisarEnCola(id);
  const producto = (await leerProductos()).find((p) => p.id === id);
  const tienda = producto?.tiendas.find((t) => clavePagina(t.url) === pagina);
  return revisarEnCola(id, tienda ? { tiendaId: tienda.id, tabId, oDescargar: true } : {});
}

// Pestaña activa del usuario: se lee solo cuando él pulsa "Leer pestaña abierta".
async function leerPestanaActiva(id) {
  const [pestana] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!pestana?.url || !/^https?:/.test(pestana.url)) return { ok: false, motivo: 'La pestaña activa no es una página web.' };
  const producto = (await leerProductos()).find((p) => p.id === id);
  if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
  // Solo la página exacta de una tienda del producto: otra página del mismo sitio podría ser otro producto.
  const url = new URL(pestana.url);
  const tienda = producto.tiendas.find((x) => {
    const destino = new URL(x.url);
    return destino.origin === url.origin && destino.pathname === url.pathname;
  });
  if (!tienda) return { ok: false, motivo: 'Esta pestaña no es la página exacta de una tienda de este producto.' };
  return revisarProducto(id, { tiendaId: tienda.id, tabId: pestana.id }, dependenciasRevision);
}

// Al abrir la página exacta de una tienda seguida, se lee sola (como mucho una vez cada 30 min),
// y solo con fuentes confiables. Requiere el permiso del sitio.
async function leerPaginaVista(url, tabId) {
  if (!url || tabId === undefined || !/^https:/.test(url)) return { ok: true, leida: false, motivo: 'no aplica' };
  const ajustes = await leerAjustes();
  if (ajustes.leerPaginasVistas === false) return { ok: true, leida: false, motivo: 'desactivado' };
  const pagina = clavePagina(url);
  const productos = await leerProductos();
  for (const producto of productos) {
    const tienda = producto.tiendas.find((x) => clavePagina(x.url) === pagina);
    if (!tienda) continue;
    if (tienda.ultimaLecturaVista && ahora() - tienda.ultimaLecturaVista < INTERVALO_LECTURA_VISTA_MS) {
      return { ok: true, leida: false, motivo: 'leída hace poco' };
    }
    if (!(await tienePermiso(url))) return { ok: true, leida: false, motivo: 'sin permiso' };
    const resultado = await revisarProducto(producto.id, { tiendaId: tienda.id, tabId, soloConfiables: true }, dependenciasRevision);
    return { ok: resultado.ok, leida: true };
  }
  return { ok: true, leida: false, motivo: 'no es una tienda seguida' };
}

// ---------- Tasas de cambio ----------

// Tasas (base USD): caché de 24 h; si no hay red, la última que haya.
async function obtenerTasas() {
  const tasas = await leerTasas();
  const t = ahora();
  if (tasas && tasasVigentes(tasas, t)) {
    return { ok: true, base: tasas.base, valores: tasas.valores, fecha: tasas.fecha, desactualizadas: false };
  }
  try {
    const respuesta = await fetch(URL_TASAS, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_RED_MS) });
    if (!respuesta.ok) throw new Error(String(respuesta.status));
    const datos = await respuesta.json();
    if (datos?.result !== 'success' || !datos.rates || typeof datos.rates !== 'object') throw new Error('formato');
    await guardarTasas({ valores: datos.rates, fecha: t });
    return { ok: true, base: BASE_TASAS, valores: datos.rates, fecha: t, desactualizadas: false };
  } catch {
    if (tasas) return { ok: true, base: tasas.base, valores: tasas.valores, fecha: tasas.fecha, desactualizadas: true };
    return { ok: false, motivo: 'No se pudieron descargar las tasas de cambio.' };
  }
}

// ---------- Operaciones de productos (siempre dentro de la cola) ----------

async function coincidenciaDe(producto) {
  if (!producto?.identificador) return null;
  const otro = (await leerProductos()).find((p) => p.id !== producto.id && p.identificador === producto.identificador);
  return otro ? { id: otro.id, nombre: otro.nombre || otro.tiendas[0].host } : null;
}

// Quien vuelve a elegir el precio en una página que ya sigue es porque el selector anterior no le sirvió.
async function cambiarAnclajes(productos, tienda, anclajes) {
  const nuevos = sanearAnclajes(anclajes).slice(0, LIMITES.ANCLAJES);
  if (nuevos.length === 0) return;
  tienda.anclajes = nuevos;
  await guardarProductos(productos);
}

async function agregarProducto(datos) {
  if (!esHttps(datos.url)) return { ok: false, motivo: 'La dirección debe empezar con https://' };
  const moneda = monedaValida(datos.moneda);
  const pagina = clavePagina(datos.url);
  return encolar(async () => {
    const productos = await leerProductos();
    const esLaPagina = (t) => clavePagina(t.url) === pagina;
    const existente = productos.find((p) => p.tiendas.some(esLaPagina));
    if (existente) {
      await cambiarAnclajes(productos, existente.tiendas.find(esLaPagina), datos.anclajes);
      return { ok: true, id: existente.id, duplicado: true };
    }
    if (productos.length >= LIMITES.PRODUCTOS) {
      return { ok: false, motivo: `Puedes seguir hasta ${LIMITES.PRODUCTOS} productos.` };
    }
    const id = crypto.randomUUID();
    productos.push({
      id,
      nombre: String(datos.nombre ?? '').slice(0, LIMITES.TEXTO_NOMBRE),
      imagen: '',
      moneda,
      objetivo: moneda ? objetivoAMinor(datos.objetivo, moneda) : null,
      intervaloMin: datos.intervaloMin ? acotar(numero(datos.intervaloMin, INTERVALO.defecto), INTERVALO.min, INTERVALO.max) : null,
      umbralCaida: null,
      rearme: -1,
      tiendas: [nuevaTienda(direccionLimpia(datos.url), datos.anclajes)],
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
  return encolar(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    const pagina = clavePagina(url);
    const existente = producto.tiendas.find((t) => clavePagina(t.url) === pagina);
    if (existente) {
      await cambiarAnclajes(productos, existente, anclajes);
      return { ok: true, duplicado: true };
    }
    if (producto.tiendas.length >= LIMITES.TIENDAS) {
      return { ok: false, motivo: `Un producto admite hasta ${LIMITES.TIENDAS} tiendas.` };
    }
    producto.tiendas.push(nuevaTienda(direccionLimpia(url), anclajes));
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function fijarObjetivo(id, valor) {
  return encolar(async () => {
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
  return encolar(async () => {
    const productos = (await leerProductos()).filter((p) => p.id !== id);
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function editarProducto(id, cambios) {
  return encolar(async () => {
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
  return encolar(async () => {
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
  return encolar(async () => {
    const productos = await leerProductos();
    const producto = productos.find((p) => p.id === id);
    if (!producto) return { ok: false, motivo: 'Producto no encontrado.' };
    producto.visto = true;
    await guardarProductos(productos);
    return { ok: true };
  });
}

async function eliminarTienda(id, tiendaId) {
  return encolar(async () => {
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
  return encolar(async () => {
    let productos = await leerProductos();
    const o = productos.find((p) => p.id === origen);
    const d = productos.find((p) => p.id === destino);
    if (!o || !d) return { ok: false, motivo: 'Producto no encontrado.' };
    const paginas = new Set(d.tiendas.map((t) => clavePagina(t.url)));
    const libres = LIMITES.TIENDAS - d.tiendas.length;
    d.tiendas.push(...o.tiendas.filter((t) => !paginas.has(clavePagina(t.url))).slice(0, Math.max(0, libres)));
    d.nombre = d.nombre || o.nombre;
    d.imagen = d.imagen || o.imagen;
    d.identificador = d.identificador || o.identificador;
    productos = productos.filter((p) => p.id !== origen);
    await guardarProductos(productos);
    return { ok: true, id: destino };
  });
}

// Importa productos de un respaldo ya leído. Las tiendas cuyo enlace ya existe se omiten.
async function importarProductos(lista) {
  if (!Array.isArray(lista)) return { ok: false, motivo: 'El respaldo no tiene productos.' };
  return encolar(async () => {
    const productos = await leerProductos();
    const paginas = new Set(productos.flatMap((p) => p.tiendas.map((t) => clavePagina(t.url))));
    const { productos: validos, omitidos: invalidos } = sanearListaProductos(lista);
    let importados = 0;
    let omitidos = invalidos;
    for (const dato of validos) {
      const tiendas = dato.tiendas.filter((t) => !paginas.has(clavePagina(t.url)));
      if (tiendas.length === 0 || productos.length >= LIMITES.PRODUCTOS) {
        omitidos++;
        continue;
      }
      tiendas.forEach((t) => paginas.add(clavePagina(t.url)));
      productos.push({
        id: crypto.randomUUID(),
        nombre: dato.nombre,
        imagen: dato.imagen,
        moneda: dato.moneda,
        objetivo: dato.objetivo,
        envio: dato.envio,
        impuestos: dato.impuestos,
        tags: dato.tags,
        kwOblig: dato.kwOblig,
        kwExcl: dato.kwExcl,
        identificador: dato.identificador,
        intervaloMin: null,
        umbralCaida: null,
        rearme: -1,
        orden: productos.length,
        visto: true,
        cambio: null,
        tiendas: tiendas.slice(0, LIMITES.TIENDAS).map((t) => nuevaTienda(t.url, t.anclajes)),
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
      metricas: estadisticas(tienda.serie, t, {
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
  return { ok: true, csv: csvTienda(producto, tienda) };
}

// ---------- Detección al navegar (detector.js) ----------

function palabrasDe(texto) {
  return new Set(normalizarTexto(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 2));
}

// Similitud de Jaccard entre dos nombres (0 a 1).
export function similitudNombres(a, b) {
  const pa = palabrasDe(a);
  const pb = palabrasDe(b);
  if (!pa.size || !pb.size) return 0;
  let comunes = 0;
  for (const p of pa) if (pb.has(p)) comunes++;
  return comunes / (pa.size + pb.size - comunes);
}

// Guarda una sugerencia solo si la página coincide con un producto que ya sigues.
// El detector manda la entrada cruda de la página (JSON-LD, microdatos y texto visible); aquí se interpreta y valida.
async function registrarDeteccion(mensaje) {
  const hallazgo = productoDeEntrada(sanearEntrada(mensaje.entrada));
  if (!esHttps(mensaje.url) || !hallazgo) return { ok: false, motivo: 'no es una página https de producto' };
  const datos = {
    url: mensaje.url,
    nombre: String(hallazgo.nombre || mensaje.titulo || '').slice(0, 200),
    identificador: String(hallazgo.identificador || '').slice(0, 80),
    precio: { minor: hallazgo.precio.minor, moneda: hallazgo.precio.moneda, decimales: hallazgo.precio.decimales },
  };
  const ajustes = await leerAjustes();
  if (ajustes.sugerir === false) return { ok: true, sugerida: false, motivo: 'desactivado' };
  const productos = await leerProductos();
  const pagina = clavePagina(datos.url);
  if (productos.some((p) => p.tiendas.some((t) => clavePagina(t.url) === pagina))) {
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
    ...sugerencias.filter((s) => clavePagina(s.url) !== pagina),
  ].slice(0, SUGERENCIAS_MAX);
  await chrome.storage.session.set({ sugerencias: lista });
  await actualizarInsignia();
  return { ok: true, sugerida: true };
}

// ---------- Mensajes del popup ----------

async function manejarMensaje(mensaje, remitente) {
  switch (mensaje?.tipo) {
    case 'listar':
      return { ok: true, productos: await leerProductos(), ajustes: await leerAjustes() };
    case 'agregar': {
      const resultado = await agregarProducto(mensaje.datos ?? {});
      if (!resultado.ok) return resultado;
      const revisado = await revisarAlGuardar(resultado.id, mensaje.datos.url, mensaje.tabId);
      return {
        ok: true,
        id: resultado.id,
        duplicado: resultado.duplicado === true,
        coincidencia: await coincidenciaDe(revisado.producto),
      };
    }
    case 'agregar-tienda': {
      const resultado = await agregarTienda(mensaje.id, mensaje.url, mensaje.anclajes);
      if (!resultado.ok) return resultado;
      await revisarAlGuardar(mensaje.id, mensaje.url, mensaje.tabId);
      return resultado;
    }
    case 'revisar':
      return revisarEnCola(mensaje.id);
    case 'leer-pestana':
      return encolar(() => leerPestanaActiva(mensaje.id));
    case 'tasas':
      return obtenerTasas();
    case 'pagina-vista':
      if (pestanasDeLectura.has(remitente?.tab?.id)) return { ok: true, leida: false, motivo: 'ventana de lectura' };
      return encolar(() => leerPaginaVista(remitente?.tab?.url, remitente?.tab?.id));
    case 'objetivo':
      return fijarObjetivo(mensaje.id, mensaje.valor);
    case 'eliminar':
      return eliminarProducto(mensaje.id);
    case 'ajustes': {
      const cambios = mensaje.cambios ?? {};
      const ajustes = await guardarAjustes(cambios);
      if ('idioma' in cambios) await crearMenuContextual();
      return { ok: true, ajustes };
    }
    case 'idioma':
      return { ok: true, preferencia: (await leerAjustes()).idioma };
    case 'detectado':
      return registrarDeteccion(mensaje);
    case 'insignia':
      return actualizarInsignia().then(() => ({ ok: true }));
    case 'metricas':
      return metricasDe(mensaje.id);
    case 'csv':
      return csvDe(mensaje.id, mensaje.tiendaId);
    case 'marcar-vistas':
      await chrome.storage.session.set({ [CLAVE_OFERTAS]: 0 });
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
      await notificarNavegador({ titulo: 'Precio capturado', texto: 'Abre Price Signal para guardarlo en tu watchlist.' });
      return { ok: true };
    }
    case 'capturar-guardar':
      return capturarYGuardar(mensaje, remitente);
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
    case 'canales':
      return { ok: true, canales: sanearCanales(await leerCanales()) };
    case 'canales-guardar': {
      // No se devuelven los secretos guardados: el popup no los necesita después de guardar.
      await guardarCanales(sanearCanales(mensaje.canales));
      return { ok: true };
    }
    case 'canales-probar': {
      // Se prueba la configuración que llega en el mensaje (aún sin guardar) o la guardada.
      const canales = mensaje.canales ?? (await leerCanales());
      return probarCanal(mensaje.canal, canales, { notificar: notificarNavegador, fetchImpl: globalThis.fetch });
    }
    default:
      return { ok: false, motivo: 'Mensaje desconocido.' };
  }
}

async function iniciarCaptura() {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!pestana?.id) return { ok: false, motivo: 'No hay una pestaña activa.' };
  if (pestana.url && !esHttps(pestana.url)) return { ok: false, motivo: 'Solo se pueden elegir precios en páginas https.' };
  await inyectarSelector(pestana.id);
  return { ok: true };
}

// Textos del idioma elegido en ajustes, para lo que la extensión muestra fuera de sus páginas.
async function textosActivos() {
  const ajustes = await leerAjustes();
  return cargarMensajes(ajustes.idioma);
}

// Los motivos y avisos se escriben en español: con ese idioma no hay nada que traducir.
async function traductor() {
  if (idiomaEfectivo((await leerAjustes()).idioma) === 'es') return (frase) => frase;
  return crearTraductor(await textosActivos());
}

// Pasa al idioma elegido los motivos de una respuesta, incluidos los de sus tiendas. Lo guardado no cambia.
async function traducirRespuesta(respuesta) {
  const traducir = await traductor();
  const conMotivo = (x) => (x.motivo ? { ...x, motivo: traducir(x.motivo) } : x);
  const salida = conMotivo(respuesta);
  if (respuesta.tiendas) salida.tiendas = respuesta.tiendas.map(conMotivo);
  if (respuesta.productos) salida.productos = respuesta.productos.map((p) => ({ ...p, tiendas: p.tiendas.map(conMotivo) }));
  return salida;
}

// Guardado desde el selector en pantalla. Si falta el permiso del sitio, abre la página de permiso y reanuda el
// guardado al concederlo. Si hay permiso, guarda el producto con el precio elegido y devuelve el precio que se leyó
// con ese selector, para confirmarlo en la misma página.
async function capturarYGuardar(mensaje, remitente) {
  const anclajes = sanearAnclajes(mensaje.anclajes);
  if (anclajes.length === 0) return { ok: false, motivo: 'No se eligió ningún precio.' };
  if (!esHttps(mensaje.url)) return { ok: false, motivo: 'Solo se pueden guardar precios de páginas https.' };
  const url = mensaje.url;
  const origen = new URL(url).origin;
  const datos = { url, anclajes, nombre: String(mensaje.nombre ?? '').trim().slice(0, LIMITES.TEXTO_NOMBRE) };
  const alta = { tipo: 'agregar', datos, tabId: remitente?.tab?.id };
  const tienePermiso = await chrome.permissions.contains({ origins: [`${origen}/*`] }).catch(() => false);
  if (!tienePermiso) {
    await chrome.storage.session.set({ permisoPendiente: { origen, mensaje: alta } });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`permiso.html?origen=${encodeURIComponent(origen)}`) });
    return { ok: false, permiso: true, origen, motivo: 'Falta el permiso de este sitio.' };
  }
  const respuesta = await manejarMensaje(alta, remitente);
  if (!respuesta.ok) return respuesta;
  const producto = (await leerProductos()).find((p) => p.id === respuesta.id);
  const pagina = clavePagina(url);
  const tienda = producto?.tiendas.find((t) => clavePagina(t.url) === pagina) ?? null;
  const minor = tienda?.ultimo?.minor;
  const moneda = producto?.moneda ?? null;
  const precio = Number.isInteger(minor) && minor > 0
    ? { minor, moneda, decimales: DECIMALES_POR_MONEDA[moneda] ?? 2 }
    : null;
  return {
    ok: true,
    id: respuesta.id,
    duplicado: respuesta.duplicado === true,
    estado: tienda?.estado ?? null,
    motivo: tienda?.motivo ?? null,
    precio,
  };
}

// El selector de precios es un script clásico: recibe sus textos y el idioma antes de cargarse.
async function inyectarSelector(tabId) {
  const { mensajes, idioma } = await textosActivos();
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (textos, idiomaElegido) => {
      window.__psTextos = textos;
      window.__psIdioma = idiomaElegido;
    },
    args: [mensajes, idioma],
  });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['interfaz/punto-y-clic.js'] });
}

// ---------- Listeners (síncronos, en el nivel superior) ----------

async function crearMenuContextual() {
  const { mensajes } = await textosActivos().catch(() => ({ mensajes: {} }));
  await new Promise((resolver) => chrome.contextMenus.removeAll(resolver));
  chrome.contextMenus.create({
    id: 'seguir-precio',
    title: mensajes.menuSeguir || 'Seguir precio / elemento',
    contexts: ['page'],
  });
}

// Lo que quedó en error o bloqueado se revisa enseguida con la versión nueva, sin esperar a su próxima revisión.
async function revisarFallidas() {
  const productos = await leerProductos();
  let hay = false;
  for (const producto of productos) {
    for (const tienda of producto.tiendas) {
      if (tienda.estado !== 'error' && tienda.estado !== 'bloqueado') continue;
      delete tienda.ultimaLecturaVista;   // un intento fallido no debe impedir leer la página al abrirla
      producto.proximaRevision = 0;
      hay = true;
    }
  }
  if (!hay) return;
  await guardarProductos(productos);
  await revisarVencidos(dependenciasRevision);
}

// Migración única: los ajustes de la sincronización de Chrome (versiones previas) pasan a este equipo.
chrome.runtime.onInstalled.addListener(async () => {
  const antiguos = await chrome.storage.sync.get(null).catch(() => ({}));
  if (Object.keys(antiguos).length) {
    await chrome.storage.local.set(antiguos);
    await chrome.storage.sync.clear();
  }
  await chrome.alarms.create(NOMBRE_ALARMA, { periodInMinutes: PERIODO_LATIDO_MIN });
  // La IA opcional se retiró: se borra la clave que pudo quedar guardada en una versión anterior.
  await chrome.storage.local.remove('iaConfig');
  await crearMenuContextual();
  // La ventana recargó la extensión porque había archivos nuevos (interfaz/recarga.js): se vuelve a abrir.
  const { recarga } = await chrome.storage.local.get('recarga');
  if (recarga && recarga === chrome.runtime.getManifest().version) {
    await chrome.storage.local.remove('recarga');
    await chrome.action.openPopup().catch(() => {});
  }
  await encolar(revisarFallidas).catch(() => {});
});

chrome.contextMenus.onClicked.addListener(async (info, pestana) => {
  if (info.menuItemId !== 'seguir-precio' || pestana?.id === undefined) return;
  if (!esHttps(pestana.url ?? '')) return;
  await inyectarSelector(pestana.id).catch(() => {});
});

chrome.alarms.get(NOMBRE_ALARMA).then((alarma) => {
  if (!alarma) chrome.alarms.create(NOMBRE_ALARMA, { periodInMinutes: PERIODO_LATIDO_MIN });
});

chrome.alarms.onAlarm.addListener((alarma) => {
  if (alarma.name === NOMBRE_ALARMA) encolar(() => revisarVencidos(dependenciasRevision)).catch(() => {});
});

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  manejarMensaje(mensaje, remitente)
    .then(traducirRespuesta)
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
