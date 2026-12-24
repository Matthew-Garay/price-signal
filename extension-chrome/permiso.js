// Página de permiso: pide el permiso de un sitio desde una pestaña de la extensión.
// Desde el popup, el diálogo de permiso puede cerrar el popup y la respuesta se pierde.
// Aquí el clic del usuario en el botón es el gesto que Chrome exige, y la pestaña queda abierta.
(() => {
  const $ = (id) => document.getElementById(id);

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

  $('sitio').textContent = valido ? destino.host : 'Dirección no válida';
  if (!valido) {
    $('conceder').disabled = true;
    estado('Esta página solo funciona con una dirección https de una tienda.', 'error');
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
      estado(`Sin permiso: Price Signal no leerá ${destino.host}.`, 'error');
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
          estado('Listo. Puedes cerrar esta pestaña y volver a abrir Price Signal.', 'ok');
        } else {
          estado(respuesta?.motivo ?? 'No se pudo guardar. Vuelve a intentarlo desde Price Signal.', 'error');
          $('conceder').disabled = false;
        }
        return;
      }
    }
    estado('Permiso concedido. Puedes cerrar esta pestaña y volver a abrir Price Signal.', 'ok');
  });
})();
