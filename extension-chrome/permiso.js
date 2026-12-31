// Página de permiso: pide el permiso de un sitio desde una pestaña de la extensión.
// Desde el popup, el diálogo de permiso puede cerrar el popup y la respuesta se pierde.
// Aquí el clic del usuario en el botón es el gesto que Chrome exige, y la pestaña queda abierta.
import { leerAjustes } from './datos/almacen.js';
import { cargarMensajes, crearT } from './interfaz/textos.js';

async function iniciar() {
  const $ = (id) => document.getElementById(id);

  const { idioma, mensajes } = await cargarMensajes((await leerAjustes()).idioma);
  const T = crearT(mensajes);
  document.documentElement.lang = idioma;
  for (const nodo of document.querySelectorAll('[data-i18n]')) nodo.textContent = T(nodo.dataset.i18n);

  const parametros = new URLSearchParams(location.search);
  const origen = parametros.get('origen') ?? '';
  let destino = null;
  try {
    destino = new URL(origen);
  } catch {
    destino = null;
  }
  const valido = !!destino && destino.protocol === 'https:';

  function estado(texto, tipo = 'info') {
    const nodo = $('estado');
    nodo.textContent = texto;
    nodo.dataset.tipo = tipo;
  }

  $('sitio').textContent = valido ? destino.host : T('per_invalida');
  if (!valido) {
    estado(T('per_invalida_texto'), 'error');
    return;
  }

  $('conceder').addEventListener('click', async () => {
    $('conceder').disabled = true;
    let concedido = false;
    try {
      concedido = await chrome.permissions.request({ origins: [`${destino.origin}/*`] });
    } catch {
      concedido = false;
    }
    if (!concedido) {
      await chrome.storage.session.remove('permisoPendiente');
      estado(T('per_negado', { sitio: destino.host }), 'error');
      $('conceder').disabled = false;
      return;
    }

    // Si el popup dejó un producto o un ajuste pendiente de este sitio, lo termina aquí.
    const { permisoPendiente = null } = await chrome.storage.session.get('permisoPendiente');
    if (permisoPendiente && permisoPendiente.origen === destino.origin) {
      await chrome.storage.session.remove('permisoPendiente');
      if (permisoPendiente.mensaje) {
        const respuesta = await chrome.runtime.sendMessage(permisoPendiente.mensaje).catch((e) => ({ ok: false, motivo: String(e) }));
        if (respuesta?.ok) {
          estado(T('per_listo'), 'ok');
        } else {
          estado(respuesta?.motivo ?? T('per_no_guardo'), 'error');
          $('conceder').disabled = false;
        }
        return;
      }
    }
    estado(T('per_concedido'), 'ok');
  });
  $('conceder').disabled = false;   // viene desactivado: antes de este punto, un clic se perdería
}

void iniciar();
