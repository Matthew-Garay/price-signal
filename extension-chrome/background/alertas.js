// Price Signal · background/alertas.js
// Qué avisar y por dónde. Tres partes:
//
//  1. evaluarAlertas (pura): decide qué alertas se disparan después de una revisión: objetivo, nuevo mínimo, caída,
//     cambio de precio (opcional), volvió al stock e imagen cambiada. Actualiza producto.activos y producto.ultimoAviso.
//  2. Canales de aviso: navegador (notificación de Chrome), ntfy, Telegram, Apps Script y Resend. Todos son
//     opcionales y empiezan apagados (el navegador empieza encendido). Cada persona usa sus propios servicios.
//  3. Envío: nunca lanza errores hacia fuera. Devuelve { canal, ok, motivo }, y quita los secretos (tokens, claves)
//     de cualquier texto de error.
//
// Privacidad: a los canales externos solo llegan avisos de precio (no el aviso de imagen), con el nombre del producto,
// el precio y el enlace de la tienda. Nada de eso pasa por servidores de Price Signal.

import { decimalesDe } from '../extraccion/moneda.js';
import { MS_MINUTO } from '../datos/historial.js';

const HISTERESIS = 0.02; // banda de 2 % para volver a avisar de objetivo
const TIMEOUT_CANAL_MS = 15000;
const MAX_LARGO_TEXTO_CANAL = 300;

export const TIPOS_OFERTA = new Set(['nuevo-minimo', 'objetivo', 'caida', 'stock']);
export const TIPOS_AVISO_EXTERNO = new Set(['objetivo', 'nuevo-minimo', 'caida', 'cambio', 'stock']);
export const CANALES = Object.freeze(['navegador', 'ntfy', 'telegram', 'appsScript', 'resend']);

const PATRON_TEMA_NTFY = /^[A-Za-z0-9_-]{1,64}$/;
const PATRON_TOKEN_TELEGRAM = /^\d{5,15}:[A-Za-z0-9_-]{30,}$/;
const PATRON_CHAT_TELEGRAM = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/;
const PATRON_APPS_SCRIPT = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/;
const PATRON_CLAVE_RESEND = /^re_[A-Za-z0-9_]{10,}$/;
const PATRON_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Precio y formato ----------

export function formatear(minor, moneda) {
  const decimales = decimalesDe(moneda ?? 'MXN');
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: moneda ?? 'MXN',
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(minor / 10 ** decimales);
}

// La tienda con el precio vigente más bajo (sin contar agotados).
export function precioMasBajo(producto) {
  let mejor = null;
  for (const tienda of producto.tiendas) {
    if (tienda.ultimo?.minor > 0 && (!mejor || tienda.ultimo.minor < mejor.ultimo.minor)) mejor = tienda;
  }
  return mejor;
}

// Mínimo de todas las series de las tiendas (sin agotados).
export function minimoHistorico(producto) {
  const valores = producto.tiendas.flatMap((t) => t.serie.map(([, precio]) => precio)).filter((precio) => precio > 0);
  return valores.length ? Math.min(...valores) : null;
}

// Un producto sin rearme propio (undefined o -1) usa la regla global.
export function rearmeEfectivo(producto, ajustes) {
  return producto.rearme === undefined || producto.rearme === -1 ? ajustes.rearme : producto.rearme;
}

// Enlace de la tienda con el precio más bajo (o la primera, si no hay precios).
export function urlMasBarata(producto) {
  return (precioMasBajo(producto) ?? producto.tiendas[0]).url;
}

// ---------- Evaluación de alertas ----------

// antes: { minimo, actual, sinStockIds: Set, imagenCambio } tomado antes de la revisión.
// Devuelve las alertas que deben enviarse ahora: [{ tipo, titulo, texto }].
export function evaluarAlertas(producto, antes, ajustes, ahoraMs) {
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

  // Los estados (objetivo, mínimo) avisan al entrar. Los eventos (caída, cambio, stock, imagen) ocurren en una lectura.
  const candidatos = [
    {
      tipo: 'objetivo',
      activo: objetivoActivo,
      estado: true,
      titulo: 'Llegó a tu precio objetivo',
      texto: () => `${nombre} cuesta ${formatear(actual, moneda)}, por debajo de tu objetivo de ${formatear(producto.objetivo, moneda)}.`,
    },
    {
      tipo: 'nuevo-minimo',
      activo: actual !== null && antes.minimo !== null && actual < antes.minimo,
      estado: true,
      titulo: 'Nuevo precio mínimo',
      texto: () => `${nombre} bajó a ${formatear(actual, moneda)}, el precio más bajo registrado.`,
    },
    {
      tipo: 'caida',
      activo: caida,
      estado: false,
      titulo: `Bajó ${pct}%`,
      texto: () => `${nombre} bajó de ${formatear(antes.actual, moneda)} a ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'cambio',
      activo: ajustes.avisoCualquierCambio === true && actual !== null && antes.actual !== null && actual !== antes.actual,
      estado: false,
      titulo: 'El precio cambió',
      texto: () => `${nombre} pasó de ${formatear(antes.actual, moneda)} a ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'stock',
      activo: stock,
      estado: false,
      titulo: 'Volvió al stock',
      texto: () => `${nombre} vuelve a estar disponible: ${formatear(actual, moneda)}.`,
    },
    {
      tipo: 'imagen',
      activo: antes.imagenCambio === true,
      estado: false,
      titulo: 'Cambió la imagen del producto',
      texto: () => `Revisa que ${nombre} siga siendo el mismo producto.`,
    },
  ];

  producto.activos = producto.activos ?? {};
  producto.ultimoAviso = producto.ultimoAviso ?? {};
  const rearme = rearmeEfectivo(producto, ajustes);
  const emitir = [];
  for (const candidato of candidatos) {
    const estabaActivo = producto.activos[candidato.tipo] === true;
    producto.activos[candidato.tipo] = candidato.activo;
    if (!candidato.activo) continue;
    // Con rearme > 0, un estado activo vuelve a avisar cada X minutos mientras siga activo.
    const previo = producto.ultimoAviso[candidato.tipo];
    const repetir = candidato.estado && rearme > 0 && previo && ahoraMs - previo.t >= rearme * MS_MINUTO;
    if (candidato.estado && estabaActivo && !repetir) continue;
    producto.ultimoAviso[candidato.tipo] = { t: ahoraMs, precio: actual };
    emitir.push({ tipo: candidato.tipo, titulo: candidato.titulo, texto: candidato.texto() });
  }
  return emitir;
}

export function contarOfertas(avisos) {
  return avisos.filter((aviso) => TIPOS_OFERTA.has(aviso.tipo)).length;
}

// ---------- Canales: configuración ----------

// Configuración por defecto. Solo el navegador viene encendido.
export function canalesDefecto() {
  return {
    navegador: { activo: true },
    ntfy: { activo: false, servidor: 'https://ntfy.sh', tema: '' },
    telegram: { activo: false, token: '', chatId: '' },
    appsScript: { activo: false, url: '' },
    resend: { activo: false, clave: '', para: '', remitente: 'onboarding@resend.dev' },
  };
}

function texto(valor, maximo) {
  return typeof valor === 'string' ? valor.trim().slice(0, maximo) : '';
}

// Deja solo los campos conocidos, con su tipo y su largo. Una configuración incompleta no se borra; se avisa al enviar.
export function sanearCanales(entrada) {
  const base = canalesDefecto();
  const origen = entrada && typeof entrada === 'object' ? entrada : {};
  const ntfy = origen.ntfy ?? {};
  const telegram = origen.telegram ?? {};
  const appsScript = origen.appsScript ?? {};
  const resend = origen.resend ?? {};
  return {
    navegador: { activo: origen.navegador?.activo !== false },
    ntfy: {
      activo: ntfy.activo === true,
      servidor: texto(ntfy.servidor, 200) || base.ntfy.servidor,
      tema: texto(ntfy.tema, 64),
    },
    telegram: {
      activo: telegram.activo === true,
      token: texto(telegram.token, 100),
      chatId: texto(telegram.chatId, 30),
    },
    appsScript: {
      activo: appsScript.activo === true,
      url: texto(appsScript.url, 300),
    },
    resend: {
      activo: resend.activo === true,
      clave: texto(resend.clave, 100),
      para: texto(resend.para, 200),
      remitente: texto(resend.remitente, 200) || base.resend.remitente,
    },
  };
}

// Origen (https://host) de un servidor ntfy, o null si no es una dirección https válida.
function origenNtfy(servidor) {
  try {
    const url = new URL(servidor);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

// Motivo para no enviar, o null si la configuración sirve.
export function validarConfiguracion(canal, config) {
  switch (canal) {
    case 'navegador':
      return null;
    case 'ntfy':
      if (!origenNtfy(config.servidor)) return 'La dirección de ntfy debe empezar con https://.';
      if (!PATRON_TEMA_NTFY.test(config.tema)) return 'Falta el tema de ntfy (letras, números, guion o guion bajo).';
      return null;
    case 'telegram':
      if (!PATRON_TOKEN_TELEGRAM.test(config.token)) return 'El token de Telegram no tiene el formato correcto.';
      if (!PATRON_CHAT_TELEGRAM.test(config.chatId)) return 'El ID del chat de Telegram no es válido.';
      return null;
    case 'appsScript':
      if (!PATRON_APPS_SCRIPT.test(config.url)) return 'La dirección de Apps Script debe ser la URL de la aplicación web que termina en /exec.';
      return null;
    case 'resend':
      if (!PATRON_CLAVE_RESEND.test(config.clave)) return 'La clave de Resend no tiene el formato correcto (empieza con re_).';
      if (!PATRON_CORREO.test(config.para)) return 'Falta el correo de destino para Resend.';
      if (!PATRON_CORREO.test(config.remitente)) return 'El remitente de Resend no es un correo válido.';
      return null;
    default:
      return 'Canal desconocido.';
  }
}

// Quita secretos de un texto antes de mostrarlo o guardarlo, y lo acorta.
export function redactar(textoOriginal, secretos = []) {
  let limpio = String(textoOriginal ?? '');
  for (const secreto of secretos) {
    if (secreto) limpio = limpio.split(secreto).join('[oculto]');
  }
  return limpio.slice(0, MAX_LARGO_TEXTO_CANAL);
}

// ---------- Canales: envío ----------

// Petición HTTP con tiempo límite. Nunca lanza: devuelve { ok, status, texto, error }.
async function pedir(fetchImpl, url, init, secretos) {
  try {
    const respuesta = await fetchImpl(url, {
      ...init,
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_CANAL_MS),
    });
    const cuerpo = await respuesta.text().catch(() => '');
    return { ok: respuesta.ok, status: respuesta.status, texto: cuerpo };
  } catch (error) {
    return { ok: false, status: 0, texto: '', error: redactar(error?.message ?? error, secretos) };
  }
}

function resultadoDeHttp(respuesta, servicio) {
  if (respuesta.error) return { ok: false, motivo: `No se pudo conectar con ${servicio}: ${respuesta.error}` };
  if (!respuesta.ok) return { ok: false, motivo: `${servicio} respondió ${respuesta.status}.` };
  return { ok: true };
}

async function enviarNtfy(config, aviso, { fetchImpl, secretos }) {
  const respuesta = await pedir(fetchImpl, `${origenNtfy(config.servidor)}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      topic: config.tema,
      title: aviso.titulo,
      message: aviso.texto,
      click: aviso.url || undefined,
    }),
  }, secretos);
  return resultadoDeHttp(respuesta, 'ntfy');
}

async function enviarTelegram(config, aviso, { fetchImpl, secretos }) {
  const respuesta = await pedir(fetchImpl, `https://api.telegram.org/bot${config.token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: config.chatId,
      text: [aviso.titulo, aviso.texto, aviso.url].filter(Boolean).join('\n'),
      disable_web_page_preview: true,
    }),
  }, secretos);
  if (respuesta.error || respuesta.ok) return resultadoDeHttp(respuesta, 'Telegram');
  let descripcion = '';
  try {
    descripcion = JSON.parse(respuesta.texto).description ?? '';
  } catch {
    // Respuesta sin JSON: se usa solo el código.
  }
  return { ok: false, motivo: redactar(descripcion || `Telegram respondió ${respuesta.status}.`, secretos) };
}

// Apps Script: la aplicación web que tú publicaste recibe el aviso como JSON y decide qué hacer con él.
async function enviarAppsScript(config, aviso, { fetchImpl, secretos }) {
  const respuesta = await pedir(fetchImpl, config.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ titulo: aviso.titulo, texto: aviso.texto, url: aviso.url || '' }),
  }, secretos);
  return resultadoDeHttp(respuesta, 'Apps Script');
}

async function enviarResend(config, aviso, { fetchImpl, secretos }) {
  const respuesta = await pedir(fetchImpl, 'https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.clave}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: config.remitente,
      to: [config.para],
      subject: aviso.titulo,
      text: [aviso.texto, aviso.url].filter(Boolean).join('\n\n'),
    }),
  }, secretos);
  if (respuesta.error || respuesta.ok) return resultadoDeHttp(respuesta, 'Resend');
  let mensaje = '';
  try {
    mensaje = JSON.parse(respuesta.texto).message ?? '';
  } catch {
    // Respuesta sin JSON.
  }
  return { ok: false, motivo: redactar(mensaje || `Resend respondió ${respuesta.status}.`, secretos) };
}

const ENVIADORES_EXTERNOS = Object.freeze({
  ntfy: enviarNtfy,
  telegram: enviarTelegram,
  appsScript: enviarAppsScript,
  resend: enviarResend,
});

function secretosDe(canal, config) {
  if (canal === 'telegram') return [config.token];
  if (canal === 'resend') return [config.clave];
  return [];
}

// Envía un aviso por un canal. deps: { fetchImpl, notificar } (notificar muestra la notificación del navegador).
export async function enviarCanal(canal, config, aviso, deps = {}) {
  if (canal === 'navegador') {
    if (typeof deps.notificar !== 'function') return { canal, ok: false, motivo: 'No hay forma de mostrar la notificación.' };
    try {
      await deps.notificar(aviso);
      return { canal, ok: true };
    } catch (error) {
      return { canal, ok: false, motivo: redactar(error?.message ?? error) };
    }
  }
  const motivoConfig = validarConfiguracion(canal, config);
  if (motivoConfig) return { canal, ok: false, motivo: motivoConfig };
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const resultado = await ENVIADORES_EXTERNOS[canal](config, aviso, { fetchImpl, secretos: secretosDe(canal, config) });
  return { canal, ...resultado };
}

// Envía un aviso por todos los canales encendidos que correspondan a su tipo.
// El navegador recibe todos los avisos; los canales externos solo los de precio.
export async function enviarAlerta(aviso, canales, deps = {}) {
  const config = sanearCanales(canales);
  const activos = CANALES.filter((canal) => config[canal].activo &&
    (canal === 'navegador' || TIPOS_AVISO_EXTERNO.has(aviso.tipo)));
  return Promise.all(activos.map((canal) => enviarCanal(canal, config[canal], aviso, deps)));
}

// Aviso de prueba para un solo canal, con texto fijo y sin datos de productos.
export async function probarCanal(canal, canales, deps = {}) {
  const config = sanearCanales(canales)[canal];
  if (!config) return { canal, ok: false, motivo: 'Canal desconocido.' };
  return enviarCanal(canal, config, {
    tipo: 'prueba',
    titulo: 'Price Signal: prueba',
    texto: 'Si recibes este aviso, el canal está bien configurado.',
    url: '',
  }, deps);
}
