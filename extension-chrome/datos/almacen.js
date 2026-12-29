// Price Signal · datos/almacen.js
// Único punto de acceso a chrome.storage para productos, ajustes y tasas de cambio.
// Las claves, los límites y los valores por defecto son los mismos que usaba la versión anterior (background.js),
// así que los datos guardados por versiones anteriores siguen sirviendo sin migración.
//
// Todas las funciones reciben el área de almacenamiento como último argumento (por defecto
// chrome.storage.local), para poder probarlas sin Chrome.

export const CLAVES = Object.freeze({ PRODUCTOS: 'productos', TASAS: 'tasas', CANALES: 'canales' });

export const LIMITES = Object.freeze({
  PRODUCTOS: 15,
  TIENDAS: 5,
  ANCLAJES: 5,
  TEXTO_NOMBRE: 200,
  TEXTO_CORTO: 120,
  ETIQUETA: 40,
  ETIQUETAS: 20,
  REARME_MAXIMO_MIN: 10080,
});

// Intervalo de revisión, en minutos: de 1 hora a 5 días.
export const INTERVALO = Object.freeze({ min: 60, max: 7200, defecto: 360 });

// Ajustes generales. Se guardan como claves sueltas de chrome.storage.local (así están en las versiones previas).
// Idioma de la interfaz: "auto" sigue al navegador. Los idiomas con textos están en _locales/.
export const PREFERENCIAS_IDIOMA = Object.freeze(['auto', 'es', 'en', 'pt', 'fr']);

export const AJUSTES_DEFECTO = Object.freeze({
  rearme: 0,
  umbralCaida: 15,
  intervaloMin: INTERVALO.defecto,
  escalarJs: true,
  sugerir: true,
  leerPaginasVistas: true,
  monedaDestino: 'original',
  avisoCualquierCambio: false,
  idioma: 'auto',
});

// Las tasas se descargan una vez al día.
export const MS_DIA_TASAS = 24 * 60 * 60 * 1000;
export const BASE_TASAS = 'USD';

function areaPorDefecto() {
  const area = globalThis.chrome?.storage?.local;
  if (!area) throw new Error('chrome.storage.local no está disponible en este contexto');
  return area;
}

function enteroEnRango(valor, minimo, maximo) {
  const numero = Number(valor);
  if (valor === '' || valor === null || !Number.isFinite(numero)) return undefined;
  return Math.min(maximo, Math.max(minimo, Math.round(numero)));
}

// Deja solo las claves conocidas, con su tipo y sus límites. Lo que no se entiende se ignora.
export function sanearAjustes(cambios = {}) {
  const limpios = {};
  if ('rearme' in cambios) limpios.rearme = enteroEnRango(cambios.rearme, 0, LIMITES.REARME_MAXIMO_MIN) ?? AJUSTES_DEFECTO.rearme;
  if ('umbralCaida' in cambios) limpios.umbralCaida = enteroEnRango(cambios.umbralCaida, 1, 90) ?? AJUSTES_DEFECTO.umbralCaida;
  if ('intervaloMin' in cambios) {
    limpios.intervaloMin = enteroEnRango(cambios.intervaloMin, INTERVALO.min, INTERVALO.max) ?? INTERVALO.defecto;
  }
  if ('escalarJs' in cambios) limpios.escalarJs = cambios.escalarJs === true;
  if ('sugerir' in cambios) limpios.sugerir = cambios.sugerir !== false;
  if ('leerPaginasVistas' in cambios) limpios.leerPaginasVistas = cambios.leerPaginasVistas !== false;
  if ('monedaDestino' in cambios) {
    const valor = String(cambios.monedaDestino ?? '').toUpperCase();
    limpios.monedaDestino = /^[A-Z]{3}$/.test(valor) ? valor : 'original';
  }
  if ('avisoCualquierCambio' in cambios) limpios.avisoCualquierCambio = cambios.avisoCualquierCambio === true;
  if ('idioma' in cambios) {
    limpios.idioma = PREFERENCIAS_IDIOMA.includes(cambios.idioma) ? cambios.idioma : AJUSTES_DEFECTO.idioma;
  }
  return limpios;
}

export async function leerProductos(area = areaPorDefecto()) {
  const datos = await area.get(CLAVES.PRODUCTOS);
  const lista = datos[CLAVES.PRODUCTOS];
  return Array.isArray(lista) ? lista : [];
}

export async function guardarProductos(lista, area = areaPorDefecto()) {
  if (!Array.isArray(lista)) throw new TypeError('guardarProductos espera una lista de productos');
  await area.set({ [CLAVES.PRODUCTOS]: lista });
}

export async function leerAjustes(area = areaPorDefecto()) {
  const guardados = await area.get({ ...AJUSTES_DEFECTO });
  return { ...AJUSTES_DEFECTO, ...sanearAjustes(guardados) };
}

// Guarda solo los ajustes saneados. Devuelve los ajustes completos tal como quedan guardados.
export async function guardarAjustes(cambios = {}, area = areaPorDefecto()) {
  const limpios = sanearAjustes(cambios);
  if (Object.keys(limpios).length) await area.set(limpios);
  return leerAjustes(area);
}

// Configuración de la IA opcional. Va en su propia clave, separada de los ajustes, para que la clave de API no entre
// en las copias de respaldo ni en la exportación. Se guarda en este equipo, sin sincronizar.
export const CLAVE_IA = 'iaConfig';
const LARGO_MINIMO_CLAVE_IA = 20;

export async function leerIa(area = areaPorDefecto()) {
  const datos = await area.get({ [CLAVE_IA]: { activa: false, clave: '' } });
  const guardado = datos[CLAVE_IA] && typeof datos[CLAVE_IA] === 'object' ? datos[CLAVE_IA] : {};
  return {
    activa: guardado.activa === true,
    clave: typeof guardado.clave === 'string' ? guardado.clave : '',
  };
}

// Cambia la IA: "activa" (booleano) y/o "clave" (texto; vacío la borra). Nunca devuelve la clave.
export async function guardarIa(cambios = {}, area = areaPorDefecto()) {
  const actual = await leerIa(area);
  const clave = 'clave' in cambios ? String(cambios.clave ?? '').trim() : actual.clave;
  if (clave && (clave.length < LARGO_MINIMO_CLAVE_IA || clave.length > 200 || /\s/.test(clave))) {
    return { ok: false, motivo: 'La clave no tiene el formato de una clave de API.' };
  }
  const nuevo = { activa: 'activa' in cambios ? cambios.activa === true : actual.activa, clave };
  await area.set({ [CLAVE_IA]: nuevo });
  return { ok: true, configuracion: { activa: nuevo.activa, tieneClave: nuevo.clave !== '' } };
}

export async function leerTasas(area = areaPorDefecto()) {
  const datos = await area.get(CLAVES.TASAS);
  const tasas = datos[CLAVES.TASAS];
  const valida = tasas && tasas.base === BASE_TASAS && tasas.valores && typeof tasas.valores === 'object';
  return valida ? tasas : null;
}

export async function guardarTasas({ valores, fecha }, area = areaPorDefecto()) {
  if (!valores || typeof valores !== 'object' || !Number.isFinite(fecha)) {
    throw new TypeError('guardarTasas necesita valores y una fecha en milisegundos');
  }
  await area.set({ [CLAVES.TASAS]: { base: BASE_TASAS, fecha, valores } });
}

// Configuración de los canales de aviso (ver background/alertas.js). Se guarda tal cual; quien la lee la valida.
export async function leerCanales(area = areaPorDefecto()) {
  const datos = await area.get(CLAVES.CANALES);
  return datos[CLAVES.CANALES] ?? null;
}

export async function guardarCanales(canales, area = areaPorDefecto()) {
  if (!canales || typeof canales !== 'object') throw new TypeError('guardarCanales espera un objeto');
  await area.set({ [CLAVES.CANALES]: canales });
}

// ¿La caché de tasas sigue vigente a esta hora?
export function tasasVigentes(tasas, ahoraMs) {
  return Boolean(tasas && Number.isFinite(tasas.fecha) && ahoraMs - tasas.fecha < MS_DIA_TASAS);
}
