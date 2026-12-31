// Price Signal · extraccion/heuristica.js
// Reglas que deciden si un número es un precio: cuotas, textos tachados, validación contra lo que se ve en la
// página, páginas de verificación y elección entre varios candidatos.
//
// Las funciones que reciben un elemento o un documento usan la API del DOM (son para el documento vivo o para
// el documento offscreen). El resto es puro.

import { parseMoneda, numeroGlobal, interpretarNumero, DECIMALES_POR_MONEDA } from './moneda.js';
import { CENTINELA_SIN_STOCK } from '../datos/historial.js';

const MAX_COINCIDENCIAS_VISIBLES = 5000;
const ETIQUETAS_TACHADAS = new Set(['DEL', 'S', 'STRIKE']);
const NODO_TEXTO = 3;
const NODO_ELEMENTO = 1;
const FILTRO_SOLO_TEXTO = 4; // NodeFilter.SHOW_TEXT
const FILTRO_ELEMENTOS_Y_TEXTO = 5; // NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
const [ACEPTAR, RECHAZAR_RAMA, SALTAR] = [1, 2, 3]; // NodeFilter.FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP

// Textos de cuotas, plazos, ahorros o cupones: un número cerca de estas palabras no es el precio del producto.
export const PATRON_CUOTA = /\b(?:msi|meses\s+sin\s+intereses|sin\s+intereses|\/\s*mes|al\s+mes|ahorr(?:as|a|o)|cup[oó]n|pagos?\s+de)\b|\b\d{1,2}\s*x\s*\$?\s*\d/i;

// Un texto parece cuota, plazo o ahorro, y no un precio de contado.
export function pareceCuota(texto) {
  return PATRON_CUOTA.test(String(texto ?? ''));
}

// ¿El nodo está dentro de un texto tachado? Revisa <del>, <s>, <strike>, el atributo style y, si existe, la hoja
// de estilos calculada.
export function estaTachado(nodo) {
  for (let n = nodo; n; n = n.parentElement) {
    if (n.nodeType !== NODO_ELEMENTO) continue;
    if (ETIQUETAS_TACHADAS.has(n.tagName)) return true;
    if (/line-through/i.test(n.getAttribute('style') || '')) return true;
    const vista = n.ownerDocument?.defaultView;
    if (vista && typeof vista.getComputedStyle === 'function' && vista.getComputedStyle(n).textDecorationLine.includes('line-through')) {
      return true;
    }
  }
  return false;
}

// Texto visible de un elemento, sin lo tachado ni las etiquetas de precio tachado.
export function textoVigente(elemento) {
  const partes = [];
  const recorrer = (nodo) => {
    for (const hijo of nodo.childNodes) {
      if (hijo.nodeType === NODO_TEXTO) {
        if (!estaTachado(hijo.parentElement)) partes.push(hijo.textContent);
      } else if (hijo.nodeType === NODO_ELEMENTO && !ETIQUETAS_TACHADAS.has(hijo.tagName)) {
        recorrer(hijo);
      }
    }
  };
  recorrer(elemento);
  return partes.join(' ').replace(/\s+/g, ' ').trim();
}

// Texto visible de toda la página, sin scripts, estilos, plantillas ni lo tachado: un precio de lista tachado no
// confirma que ese sea el precio vigente.
export function textoVisible(documento) {
  const cuerpo = documento.body;
  if (!cuerpo) return '';
  const omitir = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', ...ETIQUETAS_TACHADAS]);
  const recorredor = documento.createTreeWalker(cuerpo, FILTRO_ELEMENTOS_Y_TEXTO, (nodo) => {
    if (nodo.nodeType === NODO_TEXTO) return ACEPTAR;
    return omitir.has(nodo.tagName) || /line-through/i.test(nodo.getAttribute('style') || '') ? RECHAZAR_RAMA : SALTAR;
  });
  const partes = [];
  for (let nodo = recorredor.nextNode(); nodo; nodo = recorredor.nextNode()) partes.push(nodo.textContent);
  return partes.join(' ').replace(/\s+/g, ' ');
}

// Texto visible de un elemento y sus descendientes, sin scripts, estilos ni plantillas.
function textoDeElemento(elemento) {
  const omitir = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
  const recorredor = elemento.ownerDocument.createTreeWalker(elemento, FILTRO_SOLO_TEXTO);
  const partes = [];
  for (let nodo = recorredor.nextNode(); nodo; nodo = recorredor.nextNode()) {
    if (!omitir.has(nodo.parentElement?.tagName)) partes.push(nodo.textContent);
  }
  return partes.join(' ').replace(/\s+/g, ' ').trim();
}

// Texto del bloque más cercano (hasta 3 niveles, entre 40 y 160 caracteres) para decidir si el número es cuota.
// Nunca sube más allá de <body>: <html> incluye el <title> y el <head>, que no forman parte de lo que se ve.
function contextoCercano(elemento) {
  let nodo = elemento;
  for (let i = 0; i < 3 && nodo.parentElement && nodo.tagName !== 'BODY'; i++) {
    nodo = nodo.parentElement;
    const texto = textoDeElemento(nodo);
    if (texto.length >= 40 && texto.length <= 160) return texto;
  }
  return textoDeElemento(elemento);
}

export function contextoEsCuota(elemento) {
  return pareceCuota(contextoCercano(elemento));
}

// ¿El precio aparece en el texto visible de la página (textoVisible) con el mismo valor exacto?
export function validarContraTexto(precio, texto) {
  if (!precio || !(precio.minor > 0)) return false;
  const decimales = precio.decimales ?? DECIMALES_POR_MONEDA[precio.moneda] ?? 2;
  let revisadas = 0;
  for (const coincidencia of String(texto ?? '').matchAll(numeroGlobal())) {
    if (++revisadas > MAX_COINCIDENCIAS_VISIBLES) break;
    const valor = interpretarNumero(coincidencia[0], decimales);
    if (Number.isFinite(valor) && Math.round(valor * 10 ** decimales) === precio.minor) return true;
  }
  return false;
}

// Página de verificación (captcha, desafío de Cloudflare o acceso denegado). Una página con datos
// estructurados de producto no se considera bloqueada aunque mencione un captcha.
export function detectarBloqueo(documento) {
  const titulo = String(documento.title || '');
  if (/just a moment|attention required|captcha|access denied|acceso denegado/i.test(titulo)) return true;
  const cuerpo = (documento.body?.textContent || '').slice(0, 4000);
  const patronCuerpo = /just a moment|cf-challenge|captcha|verifica que eres humano|unusual traffic/i;
  return patronCuerpo.test(cuerpo) && !documento.querySelector('script[type="application/ld+json"]');
}

// Un candidato es { precio: { minor, moneda, decimales }, nivel, validado, disponible, datos }.
// Elige uno de la lista con estas reglas, en orden:
//   1. Si hay candidatos validados contra el texto visible, solo se consideran esos.
//   2. Si hay una referencia (último precio conocido), se toma el de precio más cercano a ella.
//   3. Si no, se toma el primero. Un candidato sin stock (-1) solo se elige si no hay ningún otro con precio.
// Devuelve null si ningún candidato tiene un precio usable.
export function elegirCandidato(candidatos, referencia = null) {
  const utiles = candidatos.filter((c) => c?.precio && (c.precio.minor > 0 || c.precio.minor === CENTINELA_SIN_STOCK));
  if (!utiles.length) return null;
  const validados = utiles.filter((c) => c.validado);
  const grupo = validados.length ? validados : utiles;
  const conPrecio = grupo.filter((c) => c.precio.minor > 0);
  if (!conPrecio.length) return grupo[0];
  if (!(referencia > 0)) return conPrecio[0];
  return conPrecio.reduce((mejor, c) => (
    Math.abs(c.precio.minor - referencia) < Math.abs(mejor.precio.minor - referencia) ? c : mejor
  ));
}

// Convierte un texto a precio solo si no parece cuota. Atajo para las lecturas de texto libre.
export function precioDeTextoLibre(texto, monedaPorDefecto = null) {
  if (pareceCuota(texto)) return null;
  return parseMoneda(texto, monedaPorDefecto);
}
