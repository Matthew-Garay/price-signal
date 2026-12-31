// Price Signal · interfaz/recarga.js
// Con la extensión cargada desde una carpeta, Chrome lee las páginas del disco cada vez que se abren, pero el service
// worker sigue siendo el de la última carga. Si los archivos cambiaron, la ventana nueva habla con un service worker
// viejo que no entiende todos sus mensajes: por ejemplo, al elegir un idioma no cambiaba nada.

// Versión que hay en el disco, si no es la que Chrome tiene cargada. Null si es la misma.
async function versionNueva() {
  const respuesta = await fetch(chrome.runtime.getURL('manifest.json')).catch(() => null);
  const manifiesto = await respuesta?.json().catch(() => null);
  return manifiesto && manifiesto.version !== chrome.runtime.getManifest().version ? manifiesto.version : null;
}

// Recarga la extensión si hay archivos nuevos; onInstalled vuelve a abrir la ventana. Devuelve true si va a recargar.
// Cada versión se intenta una sola vez: si Chrome no la toma, la ventana se abre con lo que haya.
export async function recargarSiCambio() {
  const version = await versionNueva();
  if (!version) return false;
  const { recarga } = await chrome.storage.local.get('recarga');
  if (recarga === version) return false;
  await chrome.storage.local.set({ recarga: version });
  chrome.runtime.reload();
  return true;
}
