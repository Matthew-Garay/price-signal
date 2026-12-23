const $ = (id) => document.getElementById(id);
const formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function el(tag, props = {}, ...hijos) {
  const nodo = Object.assign(document.createElement(tag), props);
  nodo.append(...hijos.filter((h) => h !== null && h !== undefined && h !== false && h !== ''));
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

const tienePrecio = (p) => typeof p.mejor_precio === 'number' && Number.isFinite(p.mejor_precio);
const enOferta = (p) => tienePrecio(p) && p.en_oferta === true;

// Ofertas primero, después el resto en el orden del archivo.
const ordenar = (productos) => [...productos].sort((a, b) => Number(enOferta(b)) - Number(enOferta(a)));

// Barra: cuánto falta para llegar al objetivo. Si ya está en oferta, se llena por completo.
function barraObjetivo(p) {
  const objetivo = Number(p.precio_objetivo) || 0;
  const precio = p.mejor_precio;
  if (enOferta(p)) {
    return el('div', { className: 'objetivo' },
      el('div', { className: 'objetivo-texto' },
        el('span', {}, 'Por debajo de tu objetivo'),
        el('b', { textContent: `${formato.format(objetivo - precio)} de ahorro` })),
      el('div', { className: 'barra' }, el('i', { style: 'width:100%' })));
  }
  const porcentaje = Math.max(0, Math.min(100, Math.round((objetivo / precio) * 100)));
  return el('div', { className: 'objetivo' },
    el('div', { className: 'objetivo-texto' },
      el('span', {}, `Objetivo ${formato.format(objetivo)}`),
      el('b', { textContent: `Faltan ${formato.format(Math.max(0, precio - objetivo))}` })),
    el('div', { className: 'barra' }, el('i', { style: `width:${porcentaje}%` })));
}

function tarjeta(p) {
  const enlace = urlSegura(p.url);
  const oferta = enOferta(p);
  const badge = oferta
    ? el('span', { className: 'badge badge-oferta', textContent: 'EN OFERTA' })
    : tienePrecio(p) && p.vigente === false
      ? el('span', { className: 'badge badge-anterior', textContent: 'Dato anterior' })
      : null;

  return el('li', { className: 'tarjeta' + (oferta ? ' en-oferta' : '') },
    el('div', { className: 'fila' }, el('h2', { className: 'nombre', textContent: p.nombre || p.id }), badge),
    tienePrecio(p)
      ? el('div', { className: 'precio-fila' },
          el('span', { className: 'precio', textContent: formato.format(p.mejor_precio) }),
          p.tienda ? el('span', { className: 'tienda', textContent: p.tienda }) : null)
      : el('div', { className: 'precio-fila' }, el('span', { className: 'precio', textContent: 'Sin precio' })),
    tienePrecio(p) ? barraObjetivo(p) : null,
    p.titulo ? el('p', { className: 'titulo', textContent: p.titulo, title: p.titulo }) : null,
    enlace
      ? el('a', { className: 'comprar', href: enlace, target: '_blank', rel: 'noopener noreferrer',
          textContent: oferta ? 'Comprar en la tienda' : 'Ver en la tienda' })
      : null,
  );
}

function pintar(estado) {
  const productos = Array.isArray(estado?.datos?.productos)
    ? estado.datos.productos.filter((p) => p && typeof p === 'object')
    : [];

  $('lista').replaceChildren(...ordenar(productos).map(tarjeta));
  $('vacio').hidden = productos.length > 0;
  $('resumen').hidden = productos.length === 0;
  $('n-productos').textContent = String(productos.length);
  $('n-ofertas').textContent = String(productos.filter(enOferta).length);

  $('actualizado').textContent = estado?.revisadoEn ? `Actualizado ${hace(estado.revisadoEn)}` : 'Sin datos todavía';
  mostrarMensaje(estado?.error ? 'No pudimos actualizar. Mostramos los últimos precios disponibles.' : '');
}

$('actualizar').addEventListener('click', async () => {
  const boton = $('actualizar');
  boton.disabled = true;
  try {
    const resultado = await chrome.runtime.sendMessage({ tipo: 'actualizar' });
    mostrarMensaje(resultado?.ok ? 'Precios actualizados.' : 'No pudimos actualizar. Intenta más tarde.', !!resultado?.ok);
  } catch {
    mostrarMensaje('No pudimos actualizar. Intenta más tarde.');
  } finally {
    boton.disabled = false;
  }
});

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area === 'local' && cambios.estado) pintar(cambios.estado.newValue);
});

(async () => {
  const { estado } = await chrome.storage.local.get('estado');
  pintar(estado);
})();
