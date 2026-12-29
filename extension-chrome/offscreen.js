// Price Signal · offscreen.js
// Documento offscreen: convierte HTML en un precio con la cascada de extraccion/cascada.js. El HTML se analiza
// sin ejecutar scripts ni cargar imágenes. El service worker cierra este documento al terminar cada lectura.
//
// Mensaje de entrada: { tipo: 'offscreen-parsear', html, anclajes, moneda, referencia, conSombra }
//   conSombra: true cuando el HTML viene de una pestaña viva y puede traer shadow roots abiertos como
//   <template shadowrootmode="open">. Esos se analizan con Document.parseHTMLUnsafe, que no ejecuta scripts.

import { extraerPrecio } from './extraccion/cascada.js';

function analizar(html, conSombra) {
  if (conSombra && typeof Document.parseHTMLUnsafe === 'function') {
    return Document.parseHTMLUnsafe(html);
  }
  return new DOMParser().parseFromString(html, 'text/html');
}

chrome.runtime.onMessage.addListener((mensaje, _remitente, responder) => {
  if (mensaje?.tipo !== 'offscreen-parsear') return false;
  (async () => {
    try {
      const documento = analizar(String(mensaje.html ?? ''), mensaje.conSombra === true);
      const lectura = await extraerPrecio(documento, {
        anclajes: Array.isArray(mensaje.anclajes) ? mensaje.anclajes : [],
        moneda: mensaje.moneda ?? null,
        referencia: Number.isInteger(mensaje.referencia) && mensaje.referencia >= 0 ? mensaje.referencia : null,
        // La IA solo se usa si el service worker la envía: la persona la activó y pidió esta lectura.
        ia: typeof mensaje.ia?.clave === 'string' ? { clave: mensaje.ia.clave } : null,
      });
      responder(lectura);
    } catch {
      responder({ ok: false, motivo: 'Error al leer el HTML de la página.' });
    }
  })();
  return true;
});
