const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const numero = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 });

// Datos de ejemplo: solo se muestran si el usuario lo activa y no hay productos reales.
const EJEMPLO = [
  { nombre: 'Audífonos de ejemplo', tienda: 'Ejemplo', mejor_precio: 4699, precio_objetivo: 5500, en_oferta: true },
  { nombre: 'Consola de ejemplo', tienda: 'Ejemplo', mejor_precio: 11544, precio_objetivo: 8500, en_oferta: false },
];

let ajustes = { tema: 'sistema', mostrarDemo: false };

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

// tipo: '' | 'ok' | 'error'
function aviso(id, texto, tipo = '') {
  const nodo = $(id);
  nodo.hidden = !texto;
  nodo.textContent = texto || '';
  nodo.classList.toggle('ok', tipo === 'ok');
  nodo.classList.toggle('error', tipo === 'error');
}

function aplicarTema() {
  document.documentElement.dataset.tema = ajustes.tema;
}

// ---------- Pestañas ----------

function mostrarTab(nombre) {
  for (const b of document.querySelectorAll('[data-tab]')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === nombre));
  }
  for (const s of ['precios', 'buscar', 'ajustes']) $('panel-' + s).hidden = s !== nombre;
}
for (const b of document.querySelectorAll('[data-tab]')) {
  b.addEventListener('click', () => mostrarTab(b.dataset.tab));
}

// ---------- Componentes ----------

// Medidor de 10 segmentos: cuánto del camino hacia el objetivo cubre el precio actual.
function medidor(precio, objetivo) {
  const enObjetivo = precio <= objetivo;
  const llenos = enObjetivo ? 10 : Math.max(0, Math.min(10, Math.round((objetivo / precio) * 10)));
  return el('div', { className: 'medidor' },
    el('div', { className: 'medidor-texto' },
      el('span', {}, `Objetivo ${fmt.format(objetivo)}`),
      el('b', {}, enObjetivo ? `Ahorras ${fmt.format(objetivo - precio)}` : `Faltan ${fmt.format(precio - objetivo)}`)),
    el('div', { className: 'segmentos', 'aria-hidden': 'true' },
      ...Array.from({ length: 10 }, (_, i) => el('i', { className: i < llenos ? 'on' : '' }))));
}

const tienePrecio = (p) => typeof p.mejor_precio === 'number' && Number.isFinite(p.mejor_precio);
const enOfertaPublicada = (p) => tienePrecio(p) && p.en_oferta === true;

function tarjetaPublicada(p) {
  const oferta = enOfertaPublicada(p);
  const enlace = urlSegura(p.url ?? '');
  const precio = tienePrecio(p) ? p.mejor_precio : null;
  return el('li', { className: 'tarjeta' + (oferta ? ' oferta' : '') + (p.demo ? ' demo' : '') },
    oferta ? el('span', { className: 'sello', textContent: 'En oferta' }) : null,
    el('div', { className: 'fila' },
      el('h3', { className: 'nombre', textContent: p.nombre || p.id }),
      p.tienda ? el('span', { className: 'tienda', textContent: p.tienda }) : null),
    el('div', { className: 'precio-linea' },
      el('span', { className: 'moneda', textContent: precio === null ? '' : '$' }),
      el('span', { className: 'precio', textContent: precio === null ? 'Sin precio' : numero.format(precio) })),
    precio !== null && p.precio_objetivo ? medidor(precio, Number(p.precio_objetivo)) : null,
    p.titulo ? el('p', { className: 'ayuda', textContent: p.titulo, title: p.titulo }) : null,
    enlace && !p.demo ? el('div', { className: 'acciones' },
      el('a', { className: 'btn', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' })) : null,
  );
}

function tarjetaSeguida(p) {
  const enObjetivo = typeof p.precio === 'number' && Boolean(p.objetivo) && p.precio <= p.objetivo;
  const enlace = urlSegura(p.url);

  const campo = el('input', {
    className: 'objetivo-campo', type: 'number', min: '0', step: 'any',
    placeholder: 'Sin objetivo', value: p.objetivo ?? '',
  });
  campo.addEventListener('change', async () => {
    const valor = parseFloat(campo.value);
    await chrome.runtime.sendMessage({ tipo: 'fijar-objetivo', id: p.id, objetivo: Number.isFinite(valor) && valor > 0 ? valor : null });
    pintarTodo();
  });

  const quitar = el('button', { className: 'btn-texto', type: 'button', textContent: 'Dejar de seguir' });
  quitar.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ tipo: 'quitar-seguido', id: p.id });
    pintarTodo();
  });

  return el('li', { className: 'tarjeta' + (enObjetivo ? ' oferta' : '') },
    enObjetivo ? el('span', { className: 'sello', textContent: 'En tu objetivo' }) : null,
    el('div', { className: 'fila' },
      el('h3', { className: 'nombre', textContent: p.nombre }),
      el('span', { className: 'tienda', textContent: p.tienda })),
    el('div', { className: 'precio-linea' },
      el('span', { className: 'moneda', textContent: typeof p.precio === 'number' ? '$' : '' }),
      el('span', { className: 'precio', textContent: typeof p.precio === 'number' ? numero.format(p.precio) : 'Sin precio' })),
    typeof p.precio === 'number' && p.objetivo ? medidor(p.precio, p.objetivo) : null,
    p.error ? el('p', { className: 'aviso-tarjeta', textContent: p.error }) : null,
    el('label', { className: 'objetivo' }, el('span', {}, 'Precio objetivo'), campo),
    el('div', { className: 'acciones' },
      enlace ? el('a', { className: 'btn', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' }) : null),
    quitar,
  );
}

function tarjetaResultado(r) {
  const envio = r.envioConfirmado ? 'envío gratis' : 'envío por confirmar';
  const seguir = el('button', { className: 'btn btn-secundario btn-pequeno', type: 'button', textContent: 'Seguir este producto' });
  seguir.addEventListener('click', async () => {
    const origen = new URL(r.url).origin + '/*';
    // El permiso se pide dentro del clic para que Chrome lo muestre.
    const concedido = await chrome.permissions.request({ origins: [origen] });
    if (!concedido) return aviso('aviso-buscar', 'Necesitamos permiso para leer esa tienda.', 'error');
    seguir.disabled = true;
    const respuesta = await chrome.runtime.sendMessage({ tipo: 'agregar-enlace', url: r.url, objetivo: null });
    seguir.disabled = false;
    aviso('aviso-buscar', respuesta?.ok ? 'Producto agregado a Tus productos.' : (respuesta?.error || 'No pudimos seguirlo.'), respuesta?.ok ? 'ok' : 'error');
    pintarTodo();
  });
  const enlace = urlSegura(r.url);
  return el('li', { className: 'tarjeta' },
    el('div', { className: 'fila' },
      el('h3', { className: 'nombre', textContent: r.titulo || 'Producto' }),
      el('span', { className: 'tienda', textContent: r.tienda })),
    el('div', { className: 'precio-linea' },
      el('span', { className: 'moneda', textContent: '$' }),
      el('span', { className: 'precio', textContent: numero.format(r.precio) })),
    el('p', { className: 'ayuda', textContent: envio }),
    el('div', { className: 'acciones' },
      enlace ? el('a', { className: 'btn btn-secundario', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ver en la tienda' }) : null),
    seguir,
  );
}

// ---------- Pintar precios ----------

function mostrarEsqueleto(activo) {
  $('skeleton').hidden = !activo;
  $('seguidos').hidden = activo;
}

async function pintarTodo() {
  const { estado, seguidos = [] } = await chrome.storage.local.get(['estado', 'seguidos']);
  const publicados = Array.isArray(estado?.datos?.productos)
    ? estado.datos.productos.filter((p) => p && typeof p === 'object')
    : [];

  $('seguidos').replaceChildren(...seguidos.map(tarjetaSeguida));
  $('seguidos-vacio').hidden = seguidos.length > 0;

  $('publicados').replaceChildren(...publicados.map(tarjetaPublicada));
  $('publicados-vacio').hidden = publicados.length > 0;

  const sinDatos = seguidos.length === 0 && publicados.length === 0;
  const usarEjemplo = ajustes.mostrarDemo && sinDatos;
  $('demo').replaceChildren(...(usarEjemplo ? EJEMPLO.map((p) => tarjetaPublicada({ ...p, demo: true })) : []));
  $('demo').hidden = !usarEjemplo;
  $('banner-demo').hidden = !usarEjemplo;

  const enObjetivo = seguidos.filter((p) => typeof p.precio === 'number' && p.objetivo && p.precio <= p.objetivo).length
    + publicados.filter(enOfertaPublicada).length;
  const total = seguidos.length + publicados.length;
  $('resumen').hidden = total === 0;
  $('n-total').textContent = String(total);
  $('n-objetivo').textContent = String(enObjetivo);

  $('actualizado').textContent = estado?.revisadoEn
    ? `Lista publicada ${hace(estado.revisadoEn)}`
    : 'Sin lista publicada todavía';
  $('estado-publicados').hidden = !estado?.error;
  $('estado-publicados').textContent = estado?.error ? `No pudimos actualizar la lista: ${estado.error}` : '';
}

// ---------- Actualizar ----------

$('actualizar').addEventListener('click', async () => {
  const boton = $('actualizar');
  boton.disabled = true;
  mostrarEsqueleto(true);
  try {
    const r = await chrome.runtime.sendMessage({ tipo: 'actualizar' });
    aviso('aviso-precios', r?.ok === false ? 'Algunos precios no se pudieron actualizar.' : 'Precios actualizados.', r?.ok === false ? 'error' : 'ok');
  } catch {
    aviso('aviso-precios', 'No pudimos actualizar. Intenta más tarde.', 'error');
  } finally {
    mostrarEsqueleto(false);
    boton.disabled = false;
    pintarTodo();
  }
});

// ---------- Buscar ----------

const ESTADOS = { ok: 'ok', 'sin-soporte': 'sin-soporte', bloqueado: 'bloqueado', limite: 'limite', error: 'error', 'sin-resultados': 'sin-soporte' };

function pintarFuentes(fuentes) {
  $('fuentes').replaceChildren(...fuentes.map((f) => el('li', { className: 'fuente estado-' + (ESTADOS[f.estado] || 'error') },
    el('b', { textContent: f.tienda }), f.mensaje)));
}

$('form-buscar').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  $('buscar-btn').disabled = true;
  $('resultados').replaceChildren();
  aviso('aviso-buscar', 'Buscando…');

  let r;
  try {
    r = await chrome.runtime.sendMessage({ tipo: 'buscar', q });
  } catch {
    r = { ok: false, error: 'No pudimos buscar. Intenta de nuevo.' };
  }
  $('buscar-btn').disabled = false;

  if (!r?.ok) return aviso('aviso-buscar', r?.error || 'No pudimos buscar.', 'error');
  pintarFuentes(r.fuentes);
  if (!r.resultados.length) {
    return aviso('aviso-buscar', 'No hay resultados automáticos para este producto. Pega su enlace en "Seguir un producto".');
  }
  aviso('aviso-buscar', `${r.resultados.length} resultados, del más barato al más caro.`, 'ok');
  $('resultados').replaceChildren(...r.resultados.map(tarjetaResultado));
});

// ---------- Seguir por enlace ----------

$('form-enlace').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const url = urlSegura($('enlace').value.trim());
  if (!url) return aviso('aviso-enlace', 'Pega un enlace https completo del producto.', 'error');
  const concedido = await chrome.permissions.request({ origins: [new URL(url).origin + '/*'] });
  if (!concedido) return aviso('aviso-enlace', 'Necesitamos permiso para leer esa tienda.', 'error');

  const valor = parseFloat($('objetivo-enlace').value);
  aviso('aviso-enlace', 'Leyendo el precio…');
  const r = await chrome.runtime.sendMessage({ tipo: 'agregar-enlace', url, objetivo: Number.isFinite(valor) ? valor : null });
  if (r?.ok) {
    $('enlace').value = '';
    $('objetivo-enlace').value = '';
    aviso('aviso-enlace', 'Listo: ya sigues este producto.', 'ok');
    pintarTodo();
    mostrarTab('precios');
  } else {
    aviso('aviso-enlace', r?.error || 'No pudimos seguir este producto.', 'error');
  }
});

$('usar-pestana').addEventListener('click', async () => {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = urlSegura(pestana?.url ?? '');
  if (!url) return aviso('aviso-enlace', 'Esta página no se puede seguir. Abre la tienda y vuelve a intentarlo.', 'error');
  $('enlace').value = url;
  aviso('aviso-enlace', '');
});

$('elegir-btn').addEventListener('click', async () => {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = urlSegura(pestana?.url ?? '');
  if (!url) return aviso('aviso-enlace', 'Esta página no se puede usar. Abre la tienda del producto.', 'error');
  const concedido = await chrome.permissions.request({ origins: [new URL(url).origin + '/*'] });
  if (!concedido) return aviso('aviso-enlace', 'Necesitamos permiso para leer esta tienda.', 'error');
  await chrome.scripting.executeScript({ target: { tabId: pestana.id }, files: ['content.js'] });
  window.close(); // libera la página para que hagas clic en el precio
});

// ---------- Ajustes ----------

async function guardarAjustes() {
  await chrome.storage.local.set({ ajustes });
}

for (const radio of document.querySelectorAll('input[name="tema"]')) {
  radio.addEventListener('change', async () => {
    if (!radio.checked) return;
    ajustes.tema = radio.value;
    aplicarTema();
    await guardarAjustes();
  });
}

$('mostrar-demo').addEventListener('change', async () => {
  ajustes.mostrarDemo = $('mostrar-demo').checked;
  await guardarAjustes();
  pintarTodo();
});

$('borrar').addEventListener('click', async () => {
  if (!confirm('¿Borrar los productos que sigues y sus avisos? Esto no se puede deshacer.')) return;
  await chrome.storage.local.remove(['seguidos', 'notificados']);
  aviso('aviso-ajustes', 'Productos borrados.', 'ok');
  pintarTodo();
});

async function cargarAjustes() {
  const { ajustes: guardados = {} } = await chrome.storage.local.get('ajustes');
  ajustes = { ...ajustes, ...guardados };
  for (const radio of document.querySelectorAll('input[name="tema"]')) radio.checked = radio.value === ajustes.tema;
  $('mostrar-demo').checked = Boolean(ajustes.mostrarDemo);
  aplicarTema();
}

// ---------- Arranque ----------

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area !== 'local') return;
  if (cambios.estado || cambios.seguidos) pintarTodo();
});

(async () => {
  await cargarAjustes();
  mostrarTab('precios');
  pintarTodo();
})();
