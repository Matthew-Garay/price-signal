// Price Signal · extraccion/cascada.js
// Punto de entrada de la extracción de precios. Recorre las fuentes de la más confiable a la menos confiable y
// devuelve la primera que da un precio usable:
//
//   1. Anclajes: el elemento que el usuario eligió con el selector visual. Muchas tiendas declaran en sus datos
//      el precio de lista y no el de la oferta, así que lo que la persona señaló manda.
//   2. Datos estructurados validados (JSON-LD, microdatos, OpenGraph) que aparecen en el texto visible.
//   3. Selectores comunes de tienda (precio, data-price, clases con "price" o "precio").
//   4. Datos estructurados sin validar, si no hubo nada mejor.
//
// Si la página es una verificación (captcha o desafío), se corta antes de leer nada. Si la tienda declara que el
// producto está agotado, eso manda sobre cualquier precio a la vista.

import { detectarBloqueo, elegirCandidato } from './heuristica.js';
import { extraerEstructurados } from './estructurados.js';
import { leerAnclaje, leerComunes } from './selector.js';
import { CENTINELA_SIN_STOCK } from '../datos/historial.js';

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
// Devuelve { ok: true, precio, nivel, validado, disponible, datos } o { ok: false, motivo, bloqueado? }.
export async function extraerPrecio(documento, opciones = {}) {
  const { anclajes = [], moneda = null, referencia = null } = opciones;
  if (detectarBloqueo(documento)) return { ok: false, bloqueado: true, motivo: MOTIVO_BLOQUEO };

  const estructurados = extraerEstructurados(documento);

  const validados = elegirCandidato(estructurados.filter((c) => c.validado), referencia);
  if (validados?.precio.minor === CENTINELA_SIN_STOCK) return aceptar(validados);

  // El elemento elegido solo dice la cifra: la moneda, el nombre y la imagen salen de lo que declara la página.
  const declarado = validados ?? estructurados[0] ?? null;
  const monedaPagina = moneda ?? declarado?.precio.moneda ?? null;
  const lecturas = anclajes.map((a) => leerAnclaje(documento, { ...a, moneda: a.moneda ?? monedaPagina }));
  const anclados = elegirCandidato(lecturas.filter((r) => r.ok), referencia);
  if (anclados) return aceptar({ ...anclados, disponible: validados?.disponible ?? null, datos: declarado?.datos });

  if (validados) return aceptar(validados);

  const comunes = elegirCandidato(leerComunes(documento, moneda), referencia);
  if (comunes) return aceptar(comunes);

  const sinValidar = elegirCandidato(estructurados, referencia);
  if (sinValidar) return aceptar(sinValidar);

  return { ok: false, motivo: MOTIVO_SIN_PRECIO };
}
