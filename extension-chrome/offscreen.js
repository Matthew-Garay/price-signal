// Price Signal · offscreen.js (Fase 1)
// Documento offscreen: convierte HTML descargado en un precio con DOMParser. No ejecuta scripts de la página
// ni carga imágenes. El service worker lo cierra al terminar cada lectura.

chrome.runtime.onMessage.addListener((mensaje, _remitente, responder) => {
  if (mensaje?.tipo !== 'offscreen-parsear') return false;
  try {
    const documento = new DOMParser().parseFromString(String(mensaje.html ?? ''), 'text/html');
    const lectura = globalThis.PPParser.extraerPrecio(documento, {
      anclajes: Array.isArray(mensaje.anclajes) ? mensaje.anclajes : [],
      moneda: mensaje.moneda ?? null,
    });
    responder(lectura);
  } catch {
    responder({ ok: false, motivo: 'Error al leer el HTML de la página.' });
  }
  return false;
});
