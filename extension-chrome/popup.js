const $ = (id) => document.getElementById(id);
const formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function el(tag, props = {}, ...hijos) {
  const nodo = Object.assign(document.createElement(tag), props);
  nodo.append(...hijos.filter(Boolean));
  return nodo;
}

function urlSegura(texto) {
  try {
    const url = new URL(texto);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// Acepta la URL raw o el enlace normal de github.com y devuelve la URL raw.
function aUrlRaw(texto) {
  let url;
  try { url = new URL(texto.trim()); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  if (url.hostname === 'raw.githubusercontent.com') return url.origin + url.pathname;
  if (url.hostname === 'github.com') {
    const partes = url.pathname.split('/').filter(Boolean); // usuario, repo, blob, rama, ...ruta
    if (partes.length >= 5 && partes[2] === 'blob') {
      return `https://raw.githubusercontent.com/${partes[0]}/${partes[1]}/${partes.slice(3).join('/')}`;
    }
  }
  return null;
}

function hace(ms) {
  const minutos = Math.round((Date.now() - ms) / 60000);
  if (minutos < 1) return 'hace un momento';
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.round(minutos / 60);
  return horas < 24 ? `hace ${horas} h` : `hace ${Math.round(horas / 24)} d`;
}

function mostrarMensaje(texto, ok = false) {
  $('mensaje').hidden = !texto;
  $('mensaje').textContent = texto || '';
  $('mensaje').classList.toggle('ok', ok);
}

function tarjeta(p) {
  const tienePrecio = typeof p.mejor_precio === 'number';
  const enlace = urlSegura(p.url);
  const badge = p.en_oferta && tienePrecio
    ? el('span', { className: 'badge badge-oferta', textContent: 'En oferta' })
    : tienePrecio && p.vigente === false
      ? el('span', { className: 'badge badge-anterior', textContent: 'Dato anterior' })
      : null;

  const fuentes = p.fuentes && typeof p.fuentes === 'object'
    ? Object.entries(p.fuentes).map(([tienda, estado]) => `${tienda}: ${estado}`).join(' · ')
    : '';

  return el('li', { className: 'tarjeta' + (p.en_oferta && tienePrecio ? ' en-oferta' : '') },
    el('div', { className: 'fila' },
      el('h2', { textContent: p.nombre || p.id }),
      badge,
    ),
    tienePrecio
      ? el('div', { className: 'precio' },
          formato.format(p.mejor_precio) + ' ',
          el('span', { className: 'tienda', textContent: p.tienda ? `en ${p.tienda}` : '' }))
      : el('div', { className: 'precio', textContent: 'Sin precio' }),
    el('p', { className: 'sutil', textContent: `Objetivo: ${formato.format(Number(p.precio_objetivo) || 0)}` }),
    p.titulo ? el('p', { className: 'titulo', textContent: p.titulo, title: p.titulo }) : null,
    enlace
      ? el('div', { className: 'pie' },
          el('a', { className: 'boton', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' }))
      : null,
    fuentes ? el('p', { className: 'fuentes', textContent: fuentes }) : null,
  );
}

function pintar(estado) {
  const productos = Array.isArray(estado?.datos?.productos) ? estado.datos.productos : [];
  $('lista').replaceChildren(...productos.filter((p) => p && typeof p === 'object').map(tarjeta));
  $('vacio').hidden = productos.length > 0;

  const partes = [];
  if (estado?.datos?.actualizado_mexico) partes.push(`Precios del ${estado.datos.actualizado_mexico}`);
  if (estado?.revisadoEn) partes.push(`revisado ${hace(estado.revisadoEn)}`);
  $('actualizado').textContent = partes.join(' · ') || 'Sin datos todavía';

  mostrarMensaje(estado?.error || '');
}

$('actualizar').addEventListener('click', async () => {
  const boton = $('actualizar');
  boton.disabled = true;
  boton.textContent = 'Actualizando…';
  try {
    const resultado = await chrome.runtime.sendMessage({ tipo: 'actualizar' });
    if (resultado?.ok) mostrarMensaje('Precios actualizados.', true);
  } catch (error) {
    mostrarMensaje('No se pudo actualizar: ' + (error?.message || 'error desconocido'));
  } finally {
    boton.disabled = false;
    boton.textContent = 'Actualizar ahora';
  }
});

$('form-config').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const raw = aUrlRaw($('url').value);
  if (!raw) {
    $('msg-config').textContent = 'La URL debe ser de raw.githubusercontent.com o de un archivo en github.com.';
    return;
  }
  $('url').value = raw;
  try {
    await chrome.storage.local.set({ urlPrecios: raw });
    $('msg-config').textContent = 'Guardado. Buscando precios…';
    const resultado = await chrome.runtime.sendMessage({ tipo: 'actualizar' });
    $('msg-config').textContent = resultado?.ok ? 'Guardado y actualizado.' : 'Guardado, pero hubo un problema (ver arriba).';
  } catch (error) {
    $('msg-config').textContent = 'No se pudo guardar: ' + (error?.message || 'error desconocido');
  }
});

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area === 'local' && cambios.estado) pintar(cambios.estado.newValue);
});

(async () => {
  const { urlPrecios = '', estado } = await chrome.storage.local.get(['urlPrecios', 'estado']);
  $('url').value = urlPrecios;
  if (!urlPrecios) $('config').open = true;
  pintar(estado);
})();
