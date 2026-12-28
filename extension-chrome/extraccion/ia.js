// Price Signal · extraccion/ia.js
// Último recurso, opcional y apagado por defecto: cuando ni los datos estructurados, ni los anclajes, ni los
// selectores comunes encuentran un precio, la IA elige el precio entre unos pocos textos de la página.
//
// Privacidad y control:
//   - Solo se envían hasta 12 textos cortos (máximo 40 caracteres) que ya tienen un monto. No se envía la página.
//   - Se usa la clave de API que pone el propio usuario (BYOK). La clave nunca va en el código ni en el repositorio.
//   - La IA responde con el número de un texto de la lista, no con un precio escrito por ella. Si el número no
//     existe, la respuesta se descarta. El precio sale del texto de la página.
//   - Un precio de este nivel no entra en las alertas automáticas (el background solo acepta json-ld, microdatos,
//     opengraph y anclaje como fuentes confiables).

import { parseMoneda } from './moneda.js';
import { textoVigente, pareceCuota } from './heuristica.js';

export const URL_API_IA = 'https://api.anthropic.com/v1/messages';
export const VERSION_API_IA = '2023-06-01';
export const MODELO_IA_DEFECTO = 'claude-haiku-5-5';
export const IA_DEFECTO = Object.freeze({ activa: false, modelo: MODELO_IA_DEFECTO });
export const MAX_FRAGMENTOS = 12;
export const MAX_LARGO_FRAGMENTO = 40;
export const TIMEOUT_IA_MS = 15000;
const MAX_ELEMENTOS_REVISADOS = 3000;
const MAX_TOKENS_RESPUESTA = 60;
const PATRON_MODELO = /^[a-z0-9.-]{3,60}$/;

const INSTRUCCION_SISTEMA = [
  'Eres un extractor de precios.',
  'Recibes una lista numerada de textos tomados de una página de tienda.',
  'Responde solo con JSON, sin texto adicional: {"indice": N}, donde N es el número del texto que muestra el precio de contado del producto principal, o {"indice": null} si ninguno lo muestra.',
  'No elijas precios tachados, cuotas, envíos, ahorros ni precios de otros productos.',
].join(' ');

// Ajustes de IA con valores seguros. Lo que no es válido vuelve al valor por defecto.
export function ajustesIaValidos(entrada = {}) {
  const modelo = typeof entrada.modelo === 'string' && PATRON_MODELO.test(entrada.modelo)
    ? entrada.modelo
    : MODELO_IA_DEFECTO;
  return { activa: entrada.activa === true, modelo };
}

// Textos cortos de la página que ya son un monto y no parecen cuota. Sin repetidos y con el orden de la página.
export function recolectarFragmentos(documento, maximo = MAX_FRAGMENTOS) {
  const vistos = new Set();
  const fragmentos = [];
  for (const elemento of [...documento.querySelectorAll('body *')].slice(0, MAX_ELEMENTOS_REVISADOS)) {
    if (fragmentos.length >= maximo) break;
    const texto = textoVigente(elemento);
    if (!texto || texto.length > MAX_LARGO_FRAGMENTO || vistos.has(texto)) continue;
    if (pareceCuota(texto) || !parseMoneda(texto)) continue;
    vistos.add(texto);
    fragmentos.push(texto);
  }
  return fragmentos;
}

// Petición a la API de mensajes. Devuelve { url, init } para pasarla a fetch.
export function construirPeticion({ clave, fragmentos, modelo = MODELO_IA_DEFECTO }) {
  const lista = fragmentos.map((texto, indice) => `${indice}: ${texto}`).join('\n');
  return {
    url: URL_API_IA,
    init: {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'content-type': 'application/json',
        'x-api-key': clave,
        'anthropic-version': VERSION_API_IA,
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: modelo,
        max_tokens: MAX_TOKENS_RESPUESTA,
        system: INSTRUCCION_SISTEMA,
        messages: [{ role: 'user', content: `Textos de la página:\n${lista}\n\n¿Cuál es el precio de contado del producto principal?` }],
      }),
    },
  };
}

const sinPrecio = { ok: false, motivo: 'la IA no encontró un precio de contado' };

// Interpreta la respuesta de la IA sobre la lista de fragmentos enviada. Función pura.
export function interpretarRespuesta(texto, fragmentos) {
  const coincidencia = String(texto ?? '').match(/\{[\s\S]*\}/);
  if (!coincidencia) return { ok: false, motivo: 'la IA respondió sin un JSON válido' };
  let datos;
  try {
    datos = JSON.parse(coincidencia[0]);
  } catch {
    return { ok: false, motivo: 'la IA respondió sin un JSON válido' };
  }
  if (datos?.indice === null) return sinPrecio;
  const indice = datos?.indice;
  if (!Number.isInteger(indice) || indice < 0 || indice >= fragmentos.length) {
    return { ok: false, motivo: 'la IA eligió un texto que no está en la lista' };
  }
  const precio = parseMoneda(fragmentos[indice]);
  if (!precio) return { ok: false, motivo: 'el texto elegido no tiene un monto válido' };
  return {
    ok: true,
    precio,
    nivel: 'ia',
    validado: true,
    disponible: null,
    datos: { nombre: '', imagen: '', identificador: '' },
  };
}

// Consulta a la IA sobre los textos con precio de la página. Nunca lanza: los errores vuelven como
// { ok: false, motivo }. fetchImpl permite probar sin red.
export async function consultarIa({ clave, documento, modelo = MODELO_IA_DEFECTO, fetchImpl = globalThis.fetch }) {
  if (typeof clave !== 'string' || clave.length < 20 || /\s/.test(clave)) {
    return { ok: false, motivo: 'falta la clave de la API de IA' };
  }
  const fragmentos = recolectarFragmentos(documento);
  if (!fragmentos.length) return { ok: false, motivo: 'no hay textos con precio que enviar a la IA' };
  const { url, init } = construirPeticion({ clave, fragmentos, modelo: ajustesIaValidos({ modelo }).modelo });
  let respuesta;
  try {
    respuesta = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_IA_MS) });
  } catch {
    return { ok: false, motivo: 'no se pudo conectar con la API de IA' };
  }
  if (!respuesta.ok) return { ok: false, motivo: `la API de IA respondió ${respuesta.status}` };
  let datos;
  try {
    datos = await respuesta.json();
  } catch {
    return { ok: false, motivo: 'la API de IA respondió sin datos válidos' };
  }
  const texto = (Array.isArray(datos?.content) ? datos.content : [])
    .filter((bloque) => bloque?.type === 'text')
    .map((bloque) => bloque.text)
    .join('');
  return interpretarRespuesta(texto, fragmentos);
}
