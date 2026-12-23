// Documento oculto que solo sirve para leer el texto de un selector en el HTML de una página.
chrome.runtime.onMessage.addListener((mensaje, _remitente, responder) => {
  if (mensaje?.tipo !== 'texto-selector') return false;
  try {
    const doc = new DOMParser().parseFromString(String(mensaje.html ?? ''), 'text/html');
    responder(doc.querySelector(mensaje.selector)?.textContent ?? '');
  } catch {
    responder('');
  }
  return false;
});
