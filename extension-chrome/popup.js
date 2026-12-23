const $ = (id) => document.getElementById(id);
const formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const numero = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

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

// Medidor de 10 segmentos: cuánto del camino hacia el objetivo ya cubre el precio actual.
function medidor(p) {
  const objetivo = Number(p.precio_objetivo) || 0;
  const precio = p.mejor_precio;
  const llenos = enOferta(p) ? 10 : Math.max(0, Math.min(10, Math.round((objetivo / precio) * 10)));
  const segmentos = el('div', { className: 'segmentos', 'aria-hidden': 'true' },
    ...Array.from({ length: 10 }, (_, i) => el('i', { className: i < llenos ? 'on' : '' })));

  const texto = enOferta(p)
    ? el('div', { className: 'medidor-texto' },
        el('span', {}, `Objetivo ${formato.format(objetivo)}`),
        el('b', {}, `Ahorras ${formato.format(objetivo - precio)}`))
    : el('div', { className: 'medidor-texto' },
        el('span', {}, `Objetivo ${formato.format(objetivo)}`),
        el('b', {}, `Faltan ${formato.format(Math.max(0, precio - objetivo))}`));

  return el('div', { className: 'medidor' }, texto, segmentos);
}

function etiqueta(p) {
  const enlace = urlSegura(p.url);
  const oferta = enOferta(p);
  const anterior = tienePrecio(p) && p.vigente === false;

  const sello = oferta
    ? el('span', { className: 'sello', textContent: '¡Oferta!' })
    : anterior
      ? el('span', { className: 'sello anterior', textContent: 'Dato anterior' })
      : null;

  return el('li', { className: 'etiqueta' + (oferta ? ' oferta' : '') },
    sello,
    el('div', { className: 'fila-superior' },
      el('h2', { className: 'nombre', textContent: p.nombre || p.id }),
      tienePrecio(p) && p.tienda ? el('span', { className: 'tienda', textContent: p.tienda }) : null),
    tienePrecio(p)
      ? el('div', { className: 'precio-linea' },
          el('span', { className: 'moneda', textContent: '$' }),
          el('span', { className: 'precio', textContent: numero.format(p.mejor_precio) }))
      : el('div', { className: 'precio-linea' }, el('span', { className: 'precio', textContent: 'Sin precio' })),
    tienePrecio(p) ? medidor(p) : null,
    p.titulo ? el('p', { className: 'titulo', textContent: p.titulo, title: p.titulo }) : null,
    enlace ? el('a', { className: 'ir', href: enlace, target: '_blank', rel: 'noopener noreferrer',
      textContent: oferta ? 'Ir a la tienda · oferta' : 'Ver en la tienda' }) : null,
  );
}

function pintar(estado) {
  const productos = Array.isArray(estado?.datos?.productos)
    ? estado.datos.productos.filter((p) => p && typeof p === 'object')
    : [];

  $('lista').replaceChildren(...ordenar(productos).map(etiqueta));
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
