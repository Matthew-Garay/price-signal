// Price Signal · extraccion/selector.js
// Lectura por selector CSS: los anclajes que el usuario eligió con el selector visual, y los selectores comunes
// de tienda que sirven cuando no hay datos estructurados ni anclajes.
//
// Un anclaje es { selector, shadow: [hosts...], etiqueta, moneda }. "shadow" lista los hosts de shadow DOM abiertos,
// de fuera hacia dentro.

import { DECIMALES_POR_MONEDA } from './moneda.js';
import { textoVigente, textoVisible, validarContraTexto, precioDeTextoLibre, contextoEsCuota } from './heuristica.js';

export const MAX_ANCLAJES = 5;
export const MAX_LARGO_SELECTOR = 500;
export const MAX_NIVELES_SHADOW = 5;
export const MAX_LARGO_ETIQUETA = 120;
const MAX_ELEMENTOS_POR_SELECTOR = 30;
const MAX_LARGO_TEXTO_PRECIO = 60;

export const SELECTORES_PRECIO_COMUNES = Object.freeze([
  '[itemprop="price"]',
  '[data-price]',
  '[class*="price" i]',
  '[class*="precio" i]',
]);

const SIN_DATOS = Object.freeze({ nombre: '', imagen: '', identificador: '' });

// Deja solo los anclajes que se pueden usar. Un selector vacío o demasiado largo se descarta. La moneda se
// acepta solo si existe en la tabla de decimales.
export function sanearAnclajes(entrada) {
  if (!Array.isArray(entrada)) return [];
  return entrada.slice(0, MAX_ANCLAJES).flatMap((ancla) => {
    if (!ancla || typeof ancla.selector !== 'string' || !ancla.selector || ancla.selector.length > MAX_LARGO_SELECTOR) {
      return [];
    }
    const shadow = Array.isArray(ancla.shadow)
      ? ancla.shadow.slice(0, MAX_NIVELES_SHADOW).filter((s) => typeof s === 'string' && s.length <= MAX_LARGO_SELECTOR)
      : [];
    const moneda = typeof ancla.moneda === 'string' && DECIMALES_POR_MONEDA[ancla.moneda] !== undefined ? ancla.moneda : null;
    return [{
      selector: ancla.selector,
      shadow,
      etiqueta: String(ancla.etiqueta ?? '').slice(0, MAX_LARGO_ETIQUETA),
      moneda,
    }];
  });
}

// Busca el elemento de un anclaje, atravesando los shadow roots abiertos. null si ya no está en la página.
export function resolverElemento(documento, anclaje) {
  let contexto = documento;
  for (const host of anclaje.shadow ?? []) {
    const elemento = contexto.querySelector(host);
    if (!elemento || !elemento.shadowRoot) return null;
    contexto = elemento.shadowRoot;
  }
  try {
    return contexto.querySelector(anclaje.selector);
  } catch {
    return null;
  }
}

// Lee el precio del elemento elegido por el usuario. El usuario lo eligió a propósito, así que no se exige
// validación contra el texto visible ni se descarta por parecer cuota.
export function leerAnclaje(documento, anclaje) {
  const elemento = resolverElemento(documento, anclaje);
  if (!elemento) return { ok: false, motivo: 'el elemento elegido ya no está en la página' };
  const precio = precioDeTextoLibre(textoVigente(elemento), anclaje.moneda ?? null);
  if (!precio) return { ok: false, motivo: 'el elemento elegido no contiene un precio' };
  return { ok: true, precio, nivel: 'anclaje', disponible: null, validado: true, datos: { ...SIN_DATOS } };
}

// Candidatos de los selectores comunes. Se descartan los elementos que parecen cuota y los textos largos.
// Cada candidato dice si su valor aparece en el texto visible.
export function leerComunes(documento, moneda = null) {
  const candidatos = [];
  const textoPagina = textoVisible(documento);
  for (const selector of SELECTORES_PRECIO_COMUNES) {
    for (const elemento of [...documento.querySelectorAll(selector)].slice(0, MAX_ELEMENTOS_POR_SELECTOR)) {
      if (contextoEsCuota(elemento)) continue;
      const texto = textoVigente(elemento);
      if (!texto || texto.length > MAX_LARGO_TEXTO_PRECIO) continue;
      const crudo = elemento.getAttribute('content') ?? elemento.getAttribute('data-price') ?? texto;
      const precio = precioDeTextoLibre(crudo, moneda);
      if (!precio) continue;
      candidatos.push({
        precio,
        nivel: 'comun',
        disponible: null,
        validado: validarContraTexto(precio, textoPagina),
        datos: { ...SIN_DATOS },
      });
    }
  }
  return candidatos;
}
