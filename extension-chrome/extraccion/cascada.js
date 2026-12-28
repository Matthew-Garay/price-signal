// Price Signal · extraccion/cascada.js
// Punto de entrada de la extracción de precios. Recorre las fuentes de la más confiable a la menos confiable y
// devuelve la primera que da un precio usable:
//
//   1. Datos estructurados validados (JSON-LD, microdatos, OpenGraph) que aparecen en el texto visible.
//   2. Anclajes: el elemento que el usuario eligió con el selector visual.
//   3. Selectores comunes de tienda (precio, data-price, clases con "price" o "precio").
//   4. Datos estructurados sin validar, si no hubo nada mejor.
//   5. IA (solo si el usuario la activó y dio su clave). Es el último recurso.
//
// Si la página es una verificación (captcha o desafío), se corta antes de leer nada.

import { detectarBloqueo, elegirCandidato } from './heuristica.js';
import { extraerEstructurados } from './estructurados.js';
import { leerAnclaje, leerComunes } from './selector.js';
import { consultarIa } from './ia.js';

export const MOTIVO_BLOQUEO = 'la página pidió verificación (CAPTCHA o desafío)';
export const MOTIVO_SIN_PRECIO = 'no se encontró un precio en la página';

const SIN_DATOS = Object.freeze({ nombre: '', imagen: '', identificador: '' });

function aceptar(candidato) {
  return {
    ok: true,
    precio: candidato.precio,
    nivel: candidato.nivel,
    validado: candidato.validado === true,
    disponible: candidato.disponible ?? null,
    datos: candidato.datos ?? { ...SIN_DATOS },
  };
}

// opciones:
//   anclajes:   anclajes guardados para el producto (ver extraccion/selector.js).
//   moneda:     moneda de la tienda, si ya se conoce; sirve cuando el texto no trae símbolo.
//   referencia: último precio conocido (en unidad mínima). Ayuda a elegir entre varios candidatos.
//   ia:         null (apagada) o { clave, modelo }. La clave la pone el usuario.
// Devuelve { ok: true, precio, nivel, validado, disponible, datos } o { ok: false, motivo, bloqueado? }.
export async function extraerPrecio(documento, opciones = {}) {
  const { anclajes = [], moneda = null, referencia = null, ia = null } = opciones;
  if (detectarBloqueo(documento)) return { ok: false, bloqueado: true, motivo: MOTIVO_BLOQUEO };

  const estructurados = extraerEstructurados(documento);

  const validados = elegirCandidato(estructurados.filter((c) => c.validado), referencia);
  if (validados) return aceptar(validados);

  const anclados = elegirCandidato(anclajes.map((a) => leerAnclaje(documento, a)).filter((r) => r.ok), referencia);
  if (anclados) return aceptar(anclados);

  const comunes = elegirCandidato(leerComunes(documento, moneda), referencia);
  if (comunes) return aceptar(comunes);

  const sinValidar = elegirCandidato(estructurados, referencia);
  if (sinValidar) return aceptar(sinValidar);

  if (ia?.clave) {
    const resultado = await consultarIa({ clave: ia.clave, documento, modelo: ia.modelo });
    if (resultado.ok) return aceptar(resultado);
    return { ok: false, motivo: MOTIVO_SIN_PRECIO, detalle: resultado.motivo };
  }
  return { ok: false, motivo: MOTIVO_SIN_PRECIO };
}
