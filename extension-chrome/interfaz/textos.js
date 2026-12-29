// Price Signal · interfaz/textos.js
// Textos de la interfaz en el idioma que eligió la persona en ajustes. "auto" sigue al idioma del navegador.
// chrome.i18n no sirve para elegir otro idioma: siempre usa el idioma de Chrome. Por eso los mensajes se leen de
// _locales/<idioma>/messages.json. El español es el idioma base: si falta una clave en otro idioma, se usa el español.
//
// No toca el DOM. Lo usan las dos páginas, el service worker (menú contextual y selector de precios) y los tests.

export const IDIOMAS = Object.freeze(['es', 'en', 'pt', 'fr']);
const IDIOMA_BASE = 'es';

// Idioma del navegador, si la extensión lo tiene. Si no, español.
export function idiomaDeNavegador() {
  const principal = String(chrome.i18n.getUILanguage?.() || IDIOMA_BASE).split('-')[0].toLowerCase();
  return IDIOMAS.includes(principal) ? principal : IDIOMA_BASE;
}

// Convierte la preferencia de ajustes ("auto" o un idioma) en el idioma que se usa de verdad.
export function idiomaEfectivo(preferencia) {
  return IDIOMAS.includes(preferencia) ? preferencia : idiomaDeNavegador();
}

async function leerMensajes(idioma) {
  const respuesta = await fetch(chrome.runtime.getURL(`_locales/${idioma}/messages.json`));
  if (!respuesta.ok) throw new Error(`No se pudo leer _locales/${idioma}/messages.json`);
  const json = await respuesta.json();
  return Object.fromEntries(Object.entries(json).map(([clave, entrada]) => [clave, entrada.message]));
}

// Carga los mensajes del idioma elegido, con el español como respaldo por clave.
// Devuelve { idioma, mensajes }. Si el idioma no tiene archivo, se usa el español.
export async function cargarMensajes(preferencia) {
  const idioma = idiomaEfectivo(preferencia);
  const base = await leerMensajes(IDIOMA_BASE);
  if (idioma === IDIOMA_BASE) return { idioma, mensajes: base };
  let propios = {};
  try {
    propios = await leerMensajes(idioma);
  } catch {
    // Sin archivo para este idioma: se muestran los textos en español.
  }
  return { idioma, mensajes: { ...base, ...propios } };
}

// Función de texto con sustitución de {nombre}. Si falta la clave, se muestra la clave.
export function crearT(mensajes) {
  return (clave, variables = {}) => {
    let texto = mensajes[clave] ?? clave;
    for (const [nombre, valor] of Object.entries(variables)) texto = texto.replaceAll(`{${nombre}}`, String(valor));
    return texto;
  };
}
