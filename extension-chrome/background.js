// Service worker de Price Signal (v2.5).
// 1) Lista publicada en GitHub (precios.json), revisada cada hora.
// 2) Productos seguidos por enlace: se abre su página en una pestaña en segundo plano y se lee el precio
//    (JSON-LD, meta o selector elegido).
// 3) Búsqueda por nombre en Mercado Libre (API pública; a veces la bloquea). Las tiendas sin búsqueda
//    permitida se marcan como "sin soporte automático".

const URL_PRECIOS = 'https://raw.githubusercontent.com/Matthew-Garay/price-signal/main/precios.json';
const URL_HISTORIAL = 'https://raw.githubusercontent.com/Matthew-Garay/price-signal/main/historial.json';
const ESTADOS_OFERTA = ['en_oferta', 'minimo_historico'];
const PUNTOS_GRAFICA = 30;
const URL_ML_BUSQUEDA = 'https://api.mercadolibre.com/sites/MLM/search';
const ALARMA = 'revisar';
const MINUTOS_ALARMA = 60;
const HORAS_POR_DEFECTO = 3;   // frecuencia de revisión de productos seguidos; 0 = solo manual
const MAX_SEGUIDOS = 15;
const PREFIJO_PUBLICADO = 'oferta:';
const PREFIJO_SEGUIDO = 'seguido:';
const TIPOS = new Set(['actualizar', 'buscar', 'agregar-enlace', 'precio-elegido', 'fijar-objetivo', 'quitar-seguido', 'marcar-leido',
  'revisar-uno', 'reordenar', 'reiniciar-historial']);
const ANCHO_RECORTE = 240;          // px: vista previa de la tienda guardada con cada producto seguido
const MAX_RECORTE_CARACTERES = 150000;
const COLOR_INSIGNIA = '#34d399';

const formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

const limpiar = (texto, max) => String(texto ?? '').trim().slice(0, max);
const sinAcentos = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function urlSegura(texto) {
  try {
    const url = new URL(texto);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const hostDe = (url) => new URL(url).hostname.replace(/^www\./, '');

async function asegurarAlarma() {
  if (!(await chrome.alarms.get(ALARMA))) {
    await chrome.alarms.create(ALARMA, { delayInMinutes: 1, periodInMinutes: MINUTOS_ALARMA });
  }
}

// ---------- Números ----------

// "1,299.50" o "1.299,50" → 1299.5. Si el último separador va seguido de 1 o 2 cifras, es decimal.
function parsePrecio(valor) {
  if (typeof valor === 'number') return valor;
  const texto = String(valor ?? '').match(/\d(?:[\d.,]*\d)?/)?.[0];
  if (!texto) return NaN;
  const ultimoPunto = texto.lastIndexOf('.');
  const ultimaComa = texto.lastIndexOf(',');
  let s = texto;
  if (ultimoPunto > -1 && ultimaComa > -1) {
    s = ultimoPunto > ultimaComa
      ? s.replace(/,/g, '')
      : s.replace(/\./g, '').replace(',', '.');
  } else {
    const separador = ultimoPunto > -1 ? '.' : ultimaComa > -1 ? ',' : '';
    if (separador) {
      const partes = s.split(separador);
      const miles = partes.length > 2 || partes[partes.length - 1].length === 3;
      s = miles ? partes.join('') : partes.join('.');
    }
  }
  return parseFloat(s);
}

// ---------- Leer precios de una página ----------
// La página se abre en una pestaña en segundo plano: así corre su JavaScript (muchas tiendas
// muestran el precio con script), se usan tus cookies y se ve lo mismo que tú ves. La pestaña
// se cierra al terminar.

const TIEMPO_CARGA_MS = 30000;

// Se inyecta en la página con chrome.scripting: debe ser autocontenida (no usa nada de este archivo).
// Reintenta hasta 10 s porque el precio puede aparecer después de cargar.
async function leerPrecioEnPagina(selector) {
  const parsePrecio = (valor) => {
    if (typeof valor === 'number') return valor;
    const texto = String(valor ?? '').match(/\d(?:[\d.,]*\d)?/)?.[0];
    if (!texto) return NaN;
    const ultimoPunto = texto.lastIndexOf('.');
    const ultimaComa = texto.lastIndexOf(',');
    let s = texto;
    if (ultimoPunto > -1 && ultimaComa > -1) {
      s = ultimoPunto > ultimaComa ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    } else {
      const separador = ultimoPunto > -1 ? '.' : ultimaComa > -1 ? ',' : '';
      if (separador) {
        const partes = s.split(separador);
        const miles = partes.length > 2 || partes[partes.length - 1].length === 3;
        s = miles ? partes.join('') : partes.join('.');
      }
    }
    return parseFloat(s);
  };
  const meta = (propiedad) =>
    document.querySelector(`meta[property="${propiedad}"], meta[name="${propiedad}"], meta[itemprop="${propiedad}"]`)?.getAttribute('content') || '';
  const buscarProducto = (nodo) => {
    if (!nodo || typeof nodo !== 'object') return null;
    if (Array.isArray(nodo)) {
      for (const n of nodo) {
        const r = buscarProducto(n);
        if (r) return r;
      }
      return null;
    }
    if ([].concat(nodo['@type'] || []).includes('Product')) return nodo;
    return buscarProducto(nodo['@graph']);
  };
  const precioDeOfertas = (ofertas) => {
    for (const o of [].concat(ofertas || [])) {
      const precio = parsePrecio(o?.price ?? o?.lowPrice);
      if (Number.isFinite(precio) && precio > 0) return { precio, moneda: o.priceCurrency || '' };
    }
    return null;
  };
  const extraer = () => {
    if (selector) {
      let el = null;
      try { el = document.querySelector(selector); } catch { el = null; }
      const precio = parsePrecio(el?.textContent);
      if (Number.isFinite(precio) && precio > 0) return { precio, nombre: '', moneda: '', imagen: '' };
    }
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let datos;
      try { datos = JSON.parse(script.textContent); } catch { continue; }
      const producto = buscarProducto(datos);
      const oferta = producto && precioDeOfertas(producto.offers);
      if (oferta) {
        const imagen = [].concat(producto.image || [])[0];
        return {
          nombre: String(producto.name || ''),
          imagen: typeof imagen === 'object' ? (imagen?.url || '') : (imagen || ''),
          ...oferta,
        };
      }
    }
    const precio = parsePrecio(meta('product:price:amount') || meta('og:price:amount'));
    if (Number.isFinite(precio) && precio > 0) {
      return { nombre: meta('og:title'), imagen: meta('og:image'), precio, moneda: meta('product:price:currency') || meta('og:price:currency') };
    }
    return null;
  };

  const inicio = Date.now();
  while (true) {
    const datos = extraer();
    if (datos) return { datos };
    if (Date.now() - inicio > 10000) {
      const texto = `${document.title} ${(document.body?.innerText || '').slice(0, 2000)}`;
      return { datos: null, bloqueada: /captcha|robot|verifica(r|ción)|access denied|acceso denegado/i.test(texto) };
    }
    await new Promise((resolver) => setTimeout(resolver, 500));
  }
}

function esperarCarga(tabId) {
  return new Promise((resolver, rechazar) => {
    let limite;
    const alCambiar = (id, info) => {
      if (id === tabId && info.status === 'complete') terminar(null);
    };
    const terminar = (error) => {
      clearTimeout(limite);
      chrome.tabs.onUpdated.removeListener(alCambiar);
      error ? rechazar(error) : resolver();
    };
    limite = setTimeout(() => terminar(new Error('La tienda tardó demasiado en responder.')), TIEMPO_CARGA_MS);
    chrome.tabs.onUpdated.addListener(alCambiar);
    chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') terminar(null); }, () => terminar(new Error('No pudimos abrir la tienda.')));
  });
}

async function permisoParaUrl(url) {
  return chrome.permissions.contains({ origins: [new URL(url).origin + '/*'] });
}

async function leerEnPestana(url, selector) {
  let pestana;
  try {
    pestana = await chrome.tabs.create({ url, active: false });
  } catch {
    throw new Error('No pudimos abrir la tienda. Intenta de nuevo.');
  }
  try {
    await esperarCarga(pestana.id);
    let resultado;
    try {
      [resultado] = await chrome.scripting.executeScript({ target: { tabId: pestana.id }, func: leerPrecioEnPagina, args: [selector] });
    } catch {
      throw new Error('No pudimos leer la página de la tienda.');
    }
    if (resultado?.result?.datos) return resultado.result.datos;
    if (resultado?.result?.bloqueada) throw new Error('La tienda pidió verificación (CAPTCHA). Abre la página en tu navegador y vuelve a intentar más tarde.');
    throw new Error(selector
      ? 'El precio elegido ya no aparece en la página. Vuelve a elegirlo.'
      : 'No encontramos el precio. Usa "Capturar precio en la página".');
  } finally {
    chrome.tabs.remove(pestana.id).catch(() => {});
  }
}

async function leerPrecio(url, selector = '') {
  if (!(await permisoParaUrl(url))) throw new Error('Falta el permiso para leer esta tienda. Vuelve a agregarla.');
  const datos = await leerEnPestana(url, selector);
  if (!Number.isFinite(datos.precio) || datos.precio <= 0) throw new Error('No encontramos el precio. Usa "Capturar precio en la página".');
  return datos;
}

// ---------- Lista publicada en GitHub ----------

async function descargarPublicados() {
  const url = new URL(URL_PRECIOS);
  url.searchParams.set('_', String(Date.now()));
  const respuesta = await fetch(url, { cache: 'no-store' });
  if (respuesta.status === 404) throw new Error('No encontramos la lista de precios (404).');
  if (!respuesta.ok) throw new Error(`GitHub respondió ${respuesta.status}.`);
  const datos = await respuesta.json();
  if (!datos || !Array.isArray(datos.productos)) throw new Error('La lista de precios no tiene el formato esperado.');
  return datos;
}

// Series de precios por producto (historial.json). Si falla, la extensión usa la serie de precios.json.
async function descargarSeries() {
  try {
    const url = new URL(URL_HISTORIAL);
    url.searchParams.set('_', String(Date.now()));
    const respuesta = await fetch(url, { cache: 'no-store' });
    if (!respuesta.ok) return {};
    const datos = await respuesta.json();
    const series = {};
    for (const [id, producto] of Object.entries(datos?.productos ?? {})) {
      series[id] = (producto?.registros ?? [])
        .filter((r) => typeof r?.precio === 'number' && Number.isFinite(r.precio) && !r.anomalo)
        .map((r) => ({ t: Date.parse(r.t), p: r.precio }))
        .filter((r) => Number.isFinite(r.t));
    }
    return series;
  } catch {
    return {};
  }
}

// Avisos de Chrome: se pueden apagar en Ajustes. Telegram y webhook no dependen de esto.
async function avisarEnChrome(id, opciones) {
  const { ajustes = {} } = await chrome.storage.local.get('ajustes');
  if (ajustes.notificarChrome === false) return;
  try {
    await chrome.notifications.create(id, { type: 'basic', iconUrl: 'icon.png', priority: 2, ...opciones });
  } catch (error) {
    console.warn('No se pudo mostrar la notificación', error);
  }
}

async function notificarPublicados(productos) {
  const { notificados = {} } = await chrome.storage.local.get('notificados');
  const siguiente = {};
  for (const p of productos) {
    if (!p || typeof p.id !== 'string') continue;
    const precio = Number(p.mejor_precio);
    const enOferta = p.en_oferta === true || ESTADOS_OFERTA.includes(p.estadisticas?.estado);
    if (!enOferta || p.mejor_precio === null || !Number.isFinite(precio)) continue;
    const previo = notificados[p.id];
    siguiente[p.id] = previo === undefined ? precio : Math.min(previo, precio);
    if (previo !== undefined && precio >= previo) continue;
    await avisarEnChrome(PREFIJO_PUBLICADO + p.id, {
      title: '¡Oferta encontrada!',
      message: `${p.nombre}\n${p.estadisticas?.estado === 'minimo_historico' ? 'Mínimo histórico: ' : ''}${formato.format(precio)} en ${p.tienda || 'tienda'} · objetivo ${formato.format(Number(p.precio_objetivo) || 0)}`,
    });
  }
  await chrome.storage.local.set({ notificados: siguiente });
}

async function revisarPublicados() {
  const { estado: anterior = {} } = await chrome.storage.local.get('estado');
  try {
    const [datos, series] = await Promise.all([descargarPublicados(), descargarSeries()]);
    // Primero se guarda el estado: el clic en la notificación busca ahí la URL del producto.
    await chrome.storage.local.set({ estado: { datos, series, error: '', revisadoEn: Date.now() } });
    await notificarPublicados(datos.productos);
    return { ok: true };
  } catch (error) {
    const mensaje = error instanceof TypeError ? 'Sin conexión con GitHub.' : (error.message || 'Error desconocido.');
    // Se conservan los últimos datos buenos para seguir mostrándolos.
    await chrome.storage.local.set({ estado: { ...anterior, error: mensaje, revisadoEn: Date.now() } });
    return { ok: false, error: mensaje };
  }
}

// ---------- Productos seguidos por enlace ----------

const leerSeguidos = async () => (await chrome.storage.local.get('seguidos')).seguidos ?? [];
const guardarSeguidos = (lista) => chrome.storage.local.set({ seguidos: lista });

// '#Audio  #sony' -> ['audio', 'sony']. Máximo 5 etiquetas de 20 caracteres.
function normalizarEtiquetas(texto) {
  const etiquetas = String(texto ?? '').toLowerCase().match(/#?[\p{L}\p{N}_-]+/gu) ?? [];
  return [...new Set(etiquetas.map((e) => e.replace(/^#/, '').slice(0, 20)).filter(Boolean))].slice(0, 5);
}

function nuevoSeguido({ url, selector = '', objetivo = null, tags = [], lectura, tienda }) {
  const ahora = Date.now();
  return {
    id: String(ahora),
    url,
    tienda,
    selector,
    nombre: limpiar(lectura.nombre, 160) || tienda,
    imagen: urlSegura(lectura.imagen ?? '') ?? '',
    recorte: typeof lectura.recorte === 'string' && lectura.recorte.startsWith('data:image/jpeg;base64,') ? lectura.recorte : '',
    moneda: lectura.moneda || '',
    objetivo: Number.isFinite(objetivo) && objetivo > 0 ? objetivo : null,
    tags,
    precio: lectura.precio,
    precioInicial: lectura.precio,
    precioMin: lectura.precio,
    historial: [{ t: ahora, p: lectura.precio }],
    revisadoEn: ahora,
    error: '',
  };
}

async function agregarPorEnlace({ url, objetivo, tags }) {
  const destino = urlSegura(limpiar(url, 2000));
  if (!destino) throw new Error('Pega un enlace https completo del producto.');
  const lista = await leerSeguidos();
  if (lista.some((p) => p.url === destino)) throw new Error('Ya sigues este producto.');
  if (lista.length >= MAX_SEGUIDOS) throw new Error(`Puedes seguir hasta ${MAX_SEGUIDOS} productos.`);

  const lectura = await leerPrecio(destino);
  await guardarSeguidos([nuevoSeguido({ url: destino, objetivo, tags: normalizarEtiquetas(tags), lectura, tienda: hostDe(destino) }), ...lista]);
  return { ok: true };
}

async function blobADataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binario = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/jpeg;base64,' + btoa(binario);
}

// Vista previa del precio elegido. Usa la captura de la pestaña visible (activeTab, concedido al
// pulsar "Capturar" en la extensión). Si algo falla, el producto se guarda igual, sin vista previa.
async function capturarRecorte(windowId, rect) {
  try {
    const captura = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    const imagen = await createImageBitmap(await (await fetch(captura)).blob());
    const escala = imagen.width / Math.max(rect.vw, 1); // la captura viene en píxeles del dispositivo
    const margen = 10;
    const sx = Math.max(0, Math.round((rect.x - margen) * escala));
    const sy = Math.max(0, Math.round((rect.y - margen) * escala));
    const sw = Math.min(imagen.width - sx, Math.round((rect.w + margen * 2) * escala));
    const sh = Math.min(imagen.height - sy, Math.round((rect.h + margen * 2) * escala));
    if (sw < 4 || sh < 4) return '';
    const ancho = Math.min(ANCHO_RECORTE, sw);
    const alto = Math.max(1, Math.round(sh * ancho / sw));
    const lienzo = new OffscreenCanvas(ancho, alto);
    lienzo.getContext('2d').drawImage(imagen, sx, sy, sw, sh, 0, 0, ancho, alto);
    const url = await blobADataUrl(await lienzo.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
    return url.length <= MAX_RECORTE_CARACTERES ? url : '';
  } catch (error) {
    console.warn('No se guardó la vista previa', error);
    return '';
  }
}

async function guardarElegido({ url, selector, texto, nombre, rect, vw, vh }, remitente) {
  if (!remitente?.tab) throw new Error('Solo la página puede enviar un precio elegido.');
  const destino = urlSegura(limpiar(url, 2000));
  if (!destino) throw new Error('Esta página no se puede seguir.');
  const precio = parsePrecio(texto);
  if (!Number.isFinite(precio) || precio <= 0) throw new Error('Ese elemento no parece un precio.');
  if (!(await permisoParaUrl(destino))) throw new Error('Falta el permiso para esta tienda.');

  const lista = await leerSeguidos();
  // Una misma página puede tener varios precios (multi-selección): el duplicado es URL + selector.
  const selectorLimpio = limpiar(selector, 500);
  if (lista.some((p) => p.url === destino && (p.selector ?? '') === selectorLimpio)) throw new Error('Ya sigues este precio.');
  if (lista.length >= MAX_SEGUIDOS) throw new Error(`Puedes seguir hasta ${MAX_SEGUIDOS} productos.`);

  const valido = rect && [rect.x, rect.y, rect.w, rect.h, vw, vh].every((n) => Number.isFinite(n) && n >= 0);
  const recorte = valido && remitente.tab.windowId !== undefined
    ? await capturarRecorte(remitente.tab.windowId, { x: rect.x, y: rect.y, w: rect.w, h: rect.h, vw, vh })
    : '';

  const seguido = nuevoSeguido({
    url: destino,
    selector: limpiar(selector, 500),
    lectura: { precio, nombre: limpiar(nombre, 160), recorte },
    tienda: hostDe(destino),
  });
  await guardarSeguidos([seguido, ...lista]);
  return { ok: true };
}

// Pone primero los productos en el orden indicado; los que no aparecen conservan su lugar relativo.
async function reordenar({ ids }) {
  if (!Array.isArray(ids)) throw new Error('Orden no válido.');
  const lista = await leerSeguidos();
  const porId = new Map(lista.map((p) => [p.id, p]));
  const primero = ids.map((id) => porId.get(String(id))).filter(Boolean);
  const usados = new Set(primero.map((p) => p.id));
  await guardarSeguidos([...primero, ...lista.filter((p) => !usados.has(p.id))]);
  return { ok: true };
}

// Deja cada historial con un solo punto: el precio actual. Los productos y sus objetivos se conservan.
async function reiniciarHistorial() {
  const ahora = Date.now();
  const lista = (await leerSeguidos()).map((p) => {
    const precio = typeof p.precio === 'number' ? p.precio : null;
    return {
      ...p,
      historial: precio === null ? [] : [{ t: ahora, p: precio }],
      precioInicial: precio,
      precioMin: precio,
    };
  });
  await guardarSeguidos(lista);
  return { ok: true };
}

async function fijarObjetivo({ id, objetivo }) {
  const lista = await leerSeguidos();
  const p = lista.find((x) => x.id === String(id));
  if (p) p.objetivo = Number.isFinite(objetivo) && objetivo > 0 ? objetivo : null;
  await guardarSeguidos(lista);
  return { ok: true };
}

async function frecuenciaHoras() {
  const { ajustes = {} } = await chrome.storage.local.get('ajustes');
  const horas = Number(ajustes.frecuenciaHoras);
  return Number.isFinite(horas) && horas >= 0 ? horas : HORAS_POR_DEFECTO;
}

async function revisarSeguidos({ forzar = false, ids = null } = {}) {
  const horas = await frecuenciaHoras();
  if (!forzar && horas === 0) return; // manual: solo cuando lo pidas
  const lista = await leerSeguidos();
  const limite = Date.now() - horas * 3600000;
  const resultados = new Map();

  for (const p of lista) {
    if (ids && !ids.includes(p.id)) continue;
    if (!forzar && p.revisadoEn > limite) continue;
    try {
      resultados.set(p.id, { lectura: await leerPrecio(p.url, p.selector) });
    } catch (error) {
      resultados.set(p.id, { error: error.message });
    }
  }
  if (!resultados.size) return;

  // Releer: el usuario pudo quitar o editar productos mientras se revisaban.
  const actuales = await leerSeguidos();
  for (const p of actuales) {
    const r = resultados.get(p.id);
    if (!r) continue;
    p.revisadoEn = Date.now();
    if (r.error) { p.error = r.error; continue; }

    p.error = '';
    const previo = p.precio;
    const nuevo = r.lectura.precio;
    p.precio = nuevo;
    p.precioMin = Math.min(p.precioMin ?? nuevo, nuevo);
    p.historial = [...(p.historial || []), { t: Date.now(), p: nuevo }].slice(-200);

    const avisar = p.objetivo
      ? nuevo <= p.objetivo && (previo === null || previo > p.objetivo)
      : previo !== null && nuevo < previo;
    if (avisar) {
      await avisarEnChrome(PREFIJO_SEGUIDO + p.id, {
        title: '¡Bajó de precio!',
        message: `${p.nombre}\n${formato.format(nuevo)} en ${p.tienda}${p.objetivo ? ` · objetivo ${formato.format(p.objetivo)}` : ''}`,
      });
    }
  }
  await guardarSeguidos(actuales);
}

// ---------- Búsqueda por nombre ----------

const PALABRAS_VACIAS = new Set(['de', 'la', 'el', 'los', 'las', 'con', 'para', 'y', 'o', 'en', 'un', 'una', 'del', 'por', 'sin']);
// Artículos que no son producto nuevo: no se muestran si la búsqueda no los pide.
const NO_NUEVO = ['reacondicionado', 'reacondicionada', 'renewed', 'refurbished', 'usado', 'usada', 'seminuevo', 'seminueva', 'open box'];
const ACCESORIOS = ['funda', 'fundas', 'estuche', 'cable', 'cables', 'repuesto', 'soporte', 'protector', 'mica', 'cargador', 'adaptador', 'correa'];

function palabrasClave(texto) {
  return [...new Set(sinAcentos(texto).split(/[^a-z0-9]+/).filter((t) => t && !PALABRAS_VACIAS.has(t)))];
}

// ¿El título es el mismo producto? Los números de modelo deben aparecer aunque vengan pegados.
function esMismoProducto(titulo, consulta) {
  const claves = palabrasClave(consulta);
  if (!claves.length) return true;
  const enTitulo = new Set(palabrasClave(titulo));
  const compacto = sinAcentos(titulo).replace(/[^a-z0-9]/g, '');
  if (ACCESORIOS.some((a) => enTitulo.has(a) && !claves.includes(a))) return false;
  if (NO_NUEVO.some((x) => sinAcentos(titulo).includes(x) && !claves.some((c) => x.includes(c)))) return false;
  const esta = (c) => enTitulo.has(c) || compacto.includes(c);
  if (claves.some((c) => /\d/.test(c) && !esta(c))) return false;
  return claves.filter(esta).length / claves.length >= 0.6;
}

async function buscarMercadoLibre(q) {
  const base = { tienda: 'Mercado Libre', resultados: [] };
  let respuesta;
  try {
    respuesta = await fetch(`${URL_ML_BUSQUEDA}?${new URLSearchParams({ q, limit: '30' })}`, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
    });
  } catch {
    return { ...base, estado: 'error', mensaje: 'Sin conexión con Mercado Libre.' };
  }
  if (respuesta.status === 401 || respuesta.status === 403) {
    return { ...base, estado: 'bloqueado', mensaje: 'Mercado Libre no permite búsquedas desde la extensión. Usa "Seguir un enlace".' };
  }
  if (respuesta.status === 429) return { ...base, estado: 'limite', mensaje: 'Mercado Libre pidió esperar. Intenta más tarde.' };
  if (!respuesta.ok) return { ...base, estado: 'error', mensaje: `Mercado Libre respondió ${respuesta.status}.` };

  const json = await respuesta.json().catch(() => ({}));
  const vistos = new Set();
  const resultados = [];
  for (const it of json.results ?? []) {
    const enlace = urlSegura(it.permalink ?? '');
    if (!enlace || vistos.has(enlace) || it.currency_id !== 'MXN' || typeof it.price !== 'number' || it.price <= 0) continue;
    const titulo = String(it.title ?? '');
    if (!esMismoProducto(titulo, q)) continue;
    vistos.add(enlace);
    resultados.push({
      titulo,
      tienda: 'Mercado Libre',
      url: enlace,
      imagen: urlSegura(it.thumbnail ?? '') ?? '',
      precio: it.price,
      envioConfirmado: Boolean(it.shipping?.free_shipping),
      total: it.price,
    });
  }
  resultados.sort((a, b) => a.precio - b.precio);
  return resultados.length
    ? { ...base, estado: 'ok', mensaje: `${resultados.length} resultados`, resultados }
    : { ...base, estado: 'sin-resultados', mensaje: 'Sin resultados del mismo producto.' };
}

async function buscarTexto(q) {
  const fuentes = [
    await buscarMercadoLibre(q),
    { tienda: 'Amazon', estado: 'sin-soporte', mensaje: 'Sin búsqueda automática permitida. Usa "Seguir un enlace".', resultados: [] },
    { tienda: 'Liverpool', estado: 'sin-soporte', mensaje: 'Sin búsqueda automática permitida. Usa "Seguir un enlace".', resultados: [] },
    { tienda: 'Walmart', estado: 'sin-soporte', mensaje: 'Sin búsqueda automática permitida. Usa "Seguir un enlace".', resultados: [] },
  ];
  const resultados = fuentes.flatMap((f) => f.resultados).sort((a, b) => a.precio - b.precio);
  return { fuentes, resultados };
}

// ---------- Insignia: ofertas sin leer ----------
// Una oferta cuenta como leída cuando abres su tarjeta; vuelve a contar si su precio cambia.

async function contarSinLeer() {
  const { estado, seguidos = [], vistos = {} } = await chrome.storage.local.get(['estado', 'seguidos', 'vistos']);
  let total = 0;
  for (const p of estado?.datos?.productos ?? []) {
    if (!p || typeof p.id !== 'string' || typeof p.mejor_precio !== 'number') continue;
    const oferta = p.en_oferta === true || ESTADOS_OFERTA.includes(p.estadisticas?.estado);
    if (oferta && vistos[PREFIJO_PUBLICADO + p.id] !== p.mejor_precio) total++;
  }
  for (const p of seguidos) {
    if (typeof p.precio === 'number' && p.objetivo && p.precio <= p.objetivo && vistos[PREFIJO_SEGUIDO + p.id] !== p.precio) total++;
  }
  return total;
}

async function actualizarInsignia() {
  try {
    const total = await contarSinLeer();
    await chrome.action.setBadgeBackgroundColor({ color: COLOR_INSIGNIA });
    await chrome.action.setBadgeText({ text: total ? String(total) : '' });
  } catch (error) {
    console.warn('No se actualizó la insignia', error);
  }
}

async function marcarLeido({ clave, precio }) {
  const valida = clave?.startsWith(PREFIJO_PUBLICADO) || clave?.startsWith(PREFIJO_SEGUIDO);
  if (!valida || !Number.isFinite(precio)) throw new Error('Oferta desconocida.');
  const { vistos = {} } = await chrome.storage.local.get('vistos');
  await chrome.storage.local.set({ vistos: { ...vistos, [clave]: precio } });
  return { ok: true };
}

// ---------- Mensajes ----------

async function manejar(mensaje, remitente) {
  switch (mensaje.tipo) {
    case 'actualizar':
      await Promise.all([revisarPublicados(), revisarSeguidos({ forzar: true })]);
      return { ok: true };
    case 'buscar':
      return { ok: true, ...(await buscarTexto(limpiar(mensaje.q, 120))) };
    case 'agregar-enlace':
      return agregarPorEnlace(mensaje);
    case 'precio-elegido':
      return guardarElegido(mensaje, remitente);
    case 'fijar-objetivo':
      return fijarObjetivo(mensaje);
    case 'quitar-seguido':
      await guardarSeguidos((await leerSeguidos()).filter((p) => p.id !== String(mensaje.id)));
      return { ok: true };
    case 'marcar-leido':
      return marcarLeido(mensaje);
    case 'revisar-uno':
      await revisarSeguidos({ forzar: true, ids: [String(mensaje.id)] });
      return { ok: true };
    case 'reordenar':
      return reordenar(mensaje);
    case 'reiniciar-historial':
      return reiniciarHistorial();
    default:
      throw new Error('Mensaje desconocido.');
  }
}

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (!TIPOS.has(mensaje?.tipo)) return false;
  manejar(mensaje, remitente).then(responder, (error) => responder({ ok: false, error: error?.message || 'Error inesperado.' }));
  return true;
});

// ---------- Eventos ----------

chrome.runtime.onInstalled.addListener(() => {
  asegurarAlarma();
  revisarPublicados();
  actualizarInsignia();
});
chrome.runtime.onStartup.addListener(() => {
  asegurarAlarma();
  actualizarInsignia();
});
asegurarAlarma();
actualizarInsignia();

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area === 'local' && (cambios.estado || cambios.seguidos || cambios.vistos)) actualizarInsignia();
});

chrome.alarms.onAlarm.addListener((alarma) => {
  if (alarma.name !== ALARMA) return;
  revisarPublicados();
  revisarSeguidos();
});

chrome.notifications.onClicked.addListener(async (id) => {
  try {
    if (id.startsWith(PREFIJO_PUBLICADO)) {
      const { estado } = await chrome.storage.local.get('estado');
      const producto = estado?.datos?.productos?.find((p) => p?.id === id.slice(PREFIJO_PUBLICADO.length));
      const url = urlSegura(producto?.url ?? '');
      if (url) await chrome.tabs.create({ url });
    } else if (id.startsWith(PREFIJO_SEGUIDO)) {
      const url = urlSegura((await leerSeguidos()).find((p) => p.id === id.slice(PREFIJO_SEGUIDO.length))?.url ?? '');
      if (url) await chrome.tabs.create({ url });
    }
  } catch (error) {
    console.warn('No se pudo abrir la oferta', error);
  } finally {
    chrome.notifications.clear(id);
  }
});
