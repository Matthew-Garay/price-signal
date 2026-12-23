// PricePulse · popup. La lógica de datos vive en background.js; aquí solo se muestra y se pide.
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const fmtExacto = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const porcentaje = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });
const ESTADOS_OFERTA = ['en_oferta', 'minimo_historico'];
const PUNTOS = 30;

// Ejemplos: solo si el usuario lo activa y no hay productos. No generan avisos.
const EJEMPLO = [
  { id: 'demo-1', nombre: 'Audífonos de ejemplo', tienda: 'Ejemplo', mejor_precio: 4699, precio_objetivo: 5500, vigente: true, tags: ['audio'], url: null,
    estadisticas: { estado: 'en_oferta', cambio_pct: -6.2 }, serie: [5199, 5050, 4900, 4699] },
  { id: 'demo-2', nombre: 'Consola de ejemplo', tienda: 'Ejemplo', mejor_precio: 11544, precio_objetivo: 8500, vigente: true, tags: ['gaming'], url: null,
    estadisticas: { estado: 'igual', cambio_pct: 0 }, serie: [11544, 11544, 11544, 11544] },
];

let ajustes = { tema: 'oscuro', mostrarDemo: false };
let filtroTag = null;

function el(tag, props = {}, ...hijos) {
  const nodo = document.createElement(tag);
  for (const [clave, valor] of Object.entries(props)) {
    if (clave.includes('-')) nodo.setAttribute(clave, valor); // aria-*, data-*
    else nodo[clave] = valor;
  }
  nodo.append(...hijos.flat().filter((h) => h !== null && h !== undefined && h !== false && h !== ''));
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
}

const tienePrecio = (p) => typeof p.mejor_precio === 'number' && Number.isFinite(p.mejor_precio);
const escalonar = (nodos) => nodos.map((nodo, i) => {
  nodo.style.setProperty('--i', String(i));
  return nodo;
});

// ---------- Tema ----------

function temaEfectivo() {
  if (ajustes.tema !== 'sistema') return ajustes.tema;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'claro' : 'oscuro';
}

function aplicarTema() {
  document.documentElement.dataset.tema = ajustes.tema;
  $('tema').setAttribute('aria-label', temaEfectivo() === 'oscuro' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
  $('tema').title = $('tema').getAttribute('aria-label');
  for (const radio of document.querySelectorAll('input[name="tema"]')) radio.checked = radio.value === ajustes.tema;
}

$('tema').addEventListener('click', async () => {
  ajustes.tema = temaEfectivo() === 'oscuro' ? 'claro' : 'oscuro';
  aplicarTema();
  await chrome.storage.local.set({ ajustes });
});

// ---------- Pestañas con indicador deslizante (180 ms) ----------

const pestanas = () => [...document.querySelectorAll('[role=tab]')];

function moverIndicador(boton) {
  if (!boton) return;
  $('indicador').style.width = `${boton.offsetWidth}px`;
  $('indicador').style.transform = `translateX(${boton.offsetLeft}px)`;
}

function mostrarTab(nombre) {
  for (const b of pestanas()) b.setAttribute('aria-selected', String(b.dataset.tab === nombre));
  for (const s of ['precios', 'agregar', 'ajustes']) $('panel-' + s).hidden = s !== nombre;
  moverIndicador(pestanas().find((b) => b.dataset.tab === nombre));
  if (nombre === 'precios') pintarTodo();
}
for (const b of pestanas()) b.addEventListener('click', () => mostrarTab(b.dataset.tab));
document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => mostrarTab(b.dataset.ir)));
window.addEventListener('resize', () => moverIndicador(pestanas().find((b) => b.getAttribute('aria-selected') === 'true')));

// ---------- Datos y estadísticas ----------

const numeros = (lista) => (lista || []).filter((x) => typeof x === 'number' && Number.isFinite(x));
const seguidoSerie = (p) => numeros((p.historial || []).map((h) => h.p)).slice(-PUNTOS);
const seguidoCambio = (p) => {
  const serie = seguidoSerie(p);
  if (serie.length < 2 || !serie[serie.length - 2]) return null;
  return (serie[serie.length - 1] - serie[serie.length - 2]) / serie[serie.length - 2] * 100;
};
const seguidoEsMinimo = (p) => {
  const serie = seguidoSerie(p);
  return serie.length >= 2 && serie[serie.length - 1] === Math.min(...serie) && serie[serie.length - 1] < Math.max(...serie);
};
const seguidoEnObjetivo = (p) => typeof p.precio === 'number' && Boolean(p.objetivo) && p.precio <= p.objetivo;
const publicadoEnOferta = (p) => p.en_oferta === true || ESTADOS_OFERTA.includes(p.estadisticas?.estado);
const publicadoEsMinimo = (p) => p.estadisticas?.estado === 'minimo_historico';

// ---------- Componentes ----------

// Mini gráfica de tendencia en SVG puro.
function sparkSvg(valores) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 92 30');
  svg.setAttribute('class', 'spark' + (valores.length < 2 ? ' vacio' : ''));
  svg.setAttribute('aria-hidden', 'true');
  if (valores.length < 2) {
    const linea = document.createElementNS(NS, 'path');
    linea.setAttribute('class', 'linea');
    linea.setAttribute('d', 'M0 15 L92 15');
    linea.setAttribute('stroke-dasharray', '3 3');
    svg.append(linea);
    return svg;
  }
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const rango = max - min || 1;
  const puntos = valores.map((v, i) => [(i / (valores.length - 1)) * 92, 3 + (1 - (v - min) / rango) * 24]);
  const trazo = puntos.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = document.createElementNS(NS, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${trazo} L92 30 L0 30 Z`);
  const linea = document.createElementNS(NS, 'path');
  linea.setAttribute('class', 'linea');
  linea.setAttribute('d', trazo);
  const [ux, uy] = puntos[puntos.length - 1];
  const punto = document.createElementNS(NS, 'circle');
  punto.setAttribute('class', 'punto');
  punto.setAttribute('cx', ux.toFixed(1));
  punto.setAttribute('cy', uy.toFixed(1));
  punto.setAttribute('r', '2.5');
  svg.append(area, linea, punto);
  return svg;
}

function insigniaCambio(cambio, minimo = false) {
  if (minimo) return el('span', { className: 'delta minimo', textContent: 'Mínimo histórico' });
  if (cambio === null || cambio === undefined) return el('span', { className: 'delta neutro num', textContent: '—' });
  if (Math.abs(cambio) < 0.05) return el('span', { className: 'delta neutro num', textContent: '= 0 %' });
  const baja = cambio < 0;
  return el('span', {
    className: `delta ${baja ? 'baja' : 'sube'} num`,
    textContent: `${baja ? '↓' : '↑'} ${porcentaje.format(Math.abs(cambio))} %`,
    title: baja ? 'Bajó frente a la revisión anterior' : 'Subió frente a la revisión anterior',
  });
}

function bloqueObjetivo(precio, objetivo) {
  const cubierto = precio <= objetivo ? 100 : Math.max(0, Math.min(100, (objetivo / precio) * 100));
  const enObjetivo = precio <= objetivo;
  const barra = el('div', { className: 'barra', 'aria-hidden': 'true' }, el('i'));
  barra.style.setProperty('--p', `${Math.round(cubierto)}%`);
  return [
    el('p', { className: 'objetivo-linea num' },
      `Objetivo ${fmtExacto.format(objetivo)} · `,
      el('b', {}, enObjetivo ? `ahorras ${fmtExacto.format(objetivo - precio)}` : `faltan ${fmtExacto.format(precio - objetivo)}`)),
    barra,
  ];
}

function etiquetasDe(p) {
  const tags = (p.tags || []).filter((t) => typeof t === 'string');
  return tags.length ? el('div', { className: 'etiquetas' }, ...tags.map((t) => el('span', { className: 'etiqueta', textContent: '#' + t }))) : null;
}

// ---------- Tarjetas ----------

function tarjetaSeguida(p) {
  const serie = seguidoSerie(p);
  const tienePrecioActual = typeof p.precio === 'number';
  const objetivoCumplido = seguidoEnObjetivo(p);
  const minimo = seguidoEsMinimo(p);
  const enlace = urlSegura(p.url);

  const campo = el('input', {
    className: 'objetivo-campo', type: 'number', min: '0', step: 'any',
    placeholder: 'Objetivo', value: p.objetivo ?? '', title: 'Precio objetivo',
    'aria-label': `Precio objetivo de ${p.nombre || 'producto'}`,
  });
  campo.addEventListener('change', async () => {
    const valor = parseFloat(campo.value);
    await chrome.runtime.sendMessage({ tipo: 'fijar-objetivo', id: p.id, objetivo: Number.isFinite(valor) && valor > 0 ? valor : null });
    pintarTodo();
  });

  const quitar = el('button', { className: 'btn btn-fantasma btn-peligro btn-pequeno', type: 'button', textContent: 'Quitar', title: 'Dejar de seguir' });
  quitar.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ tipo: 'quitar-seguido', id: p.id });
    pintarTodo();
  });

  return el('li', { className: 'tarjeta' + (minimo ? ' minimo' : objetivoCumplido ? ' en-oferta' : '') },
    el('div', { className: 'tarjeta-cabecera' },
      el('h3', { className: 'titulo', textContent: p.nombre || 'Producto', title: p.nombre || '' }),
      el('span', { className: 'tienda', textContent: p.tienda || '' })),
    el('div', { className: 'precio-fila' },
      el('div', { className: 'precio-bloque' },
        el('span', { className: 'precio num' }, tienePrecioActual ? fmtExacto.format(p.precio) : 'Sin precio'),
        tienePrecioActual ? insigniaCambio(seguidoCambio(p), minimo) : null),
      sparkSvg(serie)),
    tienePrecioActual && p.objetivo ? bloqueObjetivo(p.precio, p.objetivo) : null,
    etiquetasDe(p),
    p.error ? el('p', { className: 'error-tarjeta', textContent: p.error }) : null,
    el('div', { className: 'pie-tarjeta' },
      el('div', { className: 'acciones-tarjeta' },
        campo,
        enlace ? el('a', { className: 'enlace-tienda', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' }) : null),
      quitar));
}

function tarjetaPublicada(p, series, demo = false) {
  const minimo = publicadoEsMinimo(p);
  const oferta = publicadoEnOferta(p);
  const precio = tienePrecio(p) ? p.mejor_precio : null;
  const objetivo = Number(p.precio_objetivo) || 0;
  const serie = numeros(series[p.id] || p.serie);
  const enlace = demo ? null : urlSegura(p.url ?? '');
  const cambio = p.estadisticas?.cambio_pct;

  return el('li', { className: 'tarjeta' + (minimo ? ' minimo' : oferta ? ' en-oferta' : '') + (demo ? ' demo' : '') },
    el('div', { className: 'tarjeta-cabecera' },
      el('h3', { className: 'titulo', textContent: p.nombre || p.id, title: p.nombre || '' }),
      p.tienda ? el('span', { className: 'tienda', textContent: p.tienda }) : null),
    el('div', { className: 'precio-fila' },
      el('div', { className: 'precio-bloque' },
        el('span', { className: 'precio num' }, precio === null ? 'Sin precio' : fmtExacto.format(precio)),
        precio !== null ? insigniaCambio(typeof cambio === 'number' ? cambio : null, minimo) : null,
        p.vigente === false ? el('span', { className: 'precio-nota', textContent: 'Dato anterior' }) : null),
      sparkSvg(serie)),
    precio !== null && objetivo ? bloqueObjetivo(precio, objetivo) : null,
    etiquetasDe(p),
    enlace ? el('div', { className: 'pie-tarjeta' }, el('span'),
      el('a', { className: 'enlace-tienda', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' })) : null);
}

function tarjetaResultado(r) {
  const seguir = el('button', { className: 'btn btn-secundario btn-pequeno', type: 'button', textContent: 'Seguir' });
  seguir.addEventListener('click', async () => {
    // El permiso se pide dentro del clic para que Chrome lo muestre.
    const concedido = await chrome.permissions.request({ origins: [new URL(r.url).origin + '/*'] });
    if (!concedido) return aviso('aviso-buscar', 'Necesitamos permiso para leer esa tienda.', 'error');
    seguir.disabled = true;
    const respuesta = await chrome.runtime.sendMessage({ tipo: 'agregar-enlace', url: r.url, objetivo: null, tags: '' });
    seguir.disabled = false;
    aviso('aviso-buscar', respuesta?.ok ? 'Agregado a Tus productos.' : (respuesta?.error || 'No pudimos seguirlo.'), respuesta?.ok ? 'ok' : '');
    pintarTodo();
  });
  const enlace = urlSegura(r.url);
  return el('li', { className: 'tarjeta' },
    el('div', { className: 'tarjeta-cabecera' },
      el('h3', { className: 'titulo', textContent: r.titulo || 'Producto', title: r.titulo || '' }),
      el('span', { className: 'tienda', textContent: r.tienda })),
    el('div', { className: 'precio-fila' },
      el('span', { className: 'precio num' }, fmtExacto.format(r.precio)),
      el('span', { className: 'precio-nota', textContent: r.envioConfirmado ? 'envío gratis' : 'envío por confirmar' })),
    el('div', { className: 'pie-tarjeta' },
      enlace ? el('a', { className: 'enlace-tienda', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ver en tienda' }) : el('span'),
      seguir));
}

// ---------- Filtros por #etiqueta ----------

function pintarFiltros(etiquetas) {
  const contenedor = $('filtros');
  contenedor.hidden = etiquetas.length === 0;
  if (filtroTag && !etiquetas.includes(filtroTag)) filtroTag = null;
  const chip = (texto, activo, alPulsar) => {
    const boton = el('button', { className: 'chip', type: 'button', textContent: texto });
    boton.setAttribute('aria-pressed', String(activo));
    boton.addEventListener('click', alPulsar);
    return boton;
  };
  contenedor.replaceChildren(
    chip('Todos', filtroTag === null, () => { filtroTag = null; pintarTodo(); }),
    ...etiquetas.map((t) => chip('#' + t, filtroTag === t, () => { filtroTag = filtroTag === t ? null : t; pintarTodo(); })));
}

const coincideFiltro = (p) => !filtroTag || (p.tags || []).includes(filtroTag);

// ---------- Pintar precios ----------

function mostrarEsqueleto(activo) {
  $('skeleton').hidden = !activo;
  $('seguidos').hidden = activo;
  $('publicados').hidden = activo;
}

async function pintarTodo() {
  const { estado, seguidos = [] } = await chrome.storage.local.get(['estado', 'seguidos']);
  const publicados = Array.isArray(estado?.datos?.productos)
    ? estado.datos.productos.filter((p) => p && typeof p === 'object')
    : [];
  const series = estado?.series || {};

  const etiquetas = [...new Set([...seguidos, ...publicados].flatMap((p) => (p.tags || []).filter((t) => typeof t === 'string')))].sort();
  pintarFiltros(etiquetas);

  const seguidosVisibles = seguidos.filter(coincideFiltro);
  const publicadosVisibles = publicados.filter(coincideFiltro);
  $('seguidos').replaceChildren(...escalonar(seguidosVisibles.map(tarjetaSeguida)));
  $('seguidos-vacio').hidden = seguidos.length > 0;
  $('publicados').replaceChildren(...escalonar(publicadosVisibles.map((p) => tarjetaPublicada(p, series))));
  $('publicados-vacio').hidden = publicados.length > 0;

  const sinDatos = seguidos.length === 0 && publicados.length === 0;
  const usarEjemplo = ajustes.mostrarDemo && sinDatos;
  $('demo').replaceChildren(...escalonar(usarEjemplo ? EJEMPLO.map((p) => tarjetaPublicada(p, {}, true)) : []));
  $('demo').hidden = !usarEjemplo;
  $('banner-demo').hidden = !usarEjemplo;

  // KPIs: siempre sobre todo lo vigilado, sin filtro.
  const oferta = seguidos.filter(seguidoEnObjetivo).length + publicados.filter(publicadoEnOferta).length;
  const minimo = seguidos.filter(seguidoEsMinimo).length + publicados.filter(publicadoEsMinimo).length;
  $('kpis').hidden = seguidos.length + publicados.length === 0;
  $('k-vigilados').textContent = String(seguidos.length + publicados.length);
  $('k-oferta').textContent = String(oferta);
  $('k-minimo').textContent = String(minimo);

  if (filtroTag && seguidosVisibles.length + publicadosVisibles.length === 0) {
    aviso('aviso-precios', `Ningún producto tiene la etiqueta #${filtroTag}.`);
  } else {
    aviso('aviso-precios', '');
  }

  $('actualizado').textContent = estado?.revisadoEn ? `Revisado ${hace(estado.revisadoEn)}` : 'Sin revisar todavía';
  aviso('estado-publicados', estado?.error ? `No pudimos actualizar la lista: ${estado.error}` : '');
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
    aviso('aviso-precios', 'No pudimos actualizar. Intenta más tarde.');
  } finally {
    mostrarEsqueleto(false);
    boton.disabled = false;
    pintarTodo();
  }
});

// ---------- Agregar: buscar ----------

const CLASE_FUENTE = { ok: 'estado-ok', bloqueado: 'estado-bloqueado', limite: 'estado-limite', error: 'estado-error' };

function pintarFuentes(fuentes) {
  $('fuentes').replaceChildren(...fuentes.map((f) => el('li', {
    className: 'fuente ' + (CLASE_FUENTE[f.estado] || ''),
    title: f.mensaje || '',
  }, el('b', { textContent: f.tienda }))));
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

  if (!r?.ok) return aviso('aviso-buscar', r?.error || 'No pudimos buscar.');
  pintarFuentes(r.fuentes);
  if (!r.resultados.length) {
    return aviso('aviso-buscar', 'Sin resultados automáticos. Pega el enlace del producto en "Seguir un producto".');
  }
  aviso('aviso-buscar', `${r.resultados.length} resultados, del más barato al más caro.`, 'ok');
  $('resultados').replaceChildren(...escalonar(r.resultados.map(tarjetaResultado)));
});

// ---------- Agregar: por enlace, pestaña y captura ----------

$('form-enlace').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const url = urlSegura($('enlace').value.trim());
  if (!url) return aviso('aviso-enlace', 'Pega un enlace https completo del producto.');
  const concedido = await chrome.permissions.request({ origins: [new URL(url).origin + '/*'] });
  if (!concedido) return aviso('aviso-enlace', 'Necesitamos permiso para leer esa tienda.');

  const valor = parseFloat($('objetivo-enlace').value);
  aviso('aviso-enlace', 'Leyendo el precio…');
  const r = await chrome.runtime.sendMessage({
    tipo: 'agregar-enlace', url, objetivo: Number.isFinite(valor) ? valor : null, tags: $('etiquetas-enlace').value,
  });
  if (r?.ok) {
    $('enlace').value = '';
    $('objetivo-enlace').value = '';
    $('etiquetas-enlace').value = '';
    mostrarTab('precios');
    aviso('aviso-precios', 'Listo: ya sigues este producto.', 'ok');
  } else {
    aviso('aviso-enlace', r?.error || 'No pudimos seguir este producto.');
  }
});

$('usar-pestana').addEventListener('click', async () => {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = urlSegura(pestana?.url ?? '');
  if (!url) return aviso('aviso-enlace', 'Esta página no se puede seguir. Abre la tienda del producto.');
  $('enlace').value = url;
  aviso('aviso-enlace', '');
});

$('capturar-btn').addEventListener('click', async () => {
  const [pestana] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = urlSegura(pestana?.url ?? '');
  if (!url) return aviso('aviso-enlace', 'Esta página no se puede capturar. Abre la tienda del producto.');
  const concedido = await chrome.permissions.request({ origins: [new URL(url).origin + '/*'] });
  if (!concedido) return aviso('aviso-enlace', 'Necesitamos permiso para leer esta tienda.');
  try {
    await chrome.scripting.executeScript({ target: { tabId: pestana.id }, files: ['content.js'] });
  } catch {
    return aviso('aviso-enlace', 'No pudimos activar la captura en esta página.');
  }
  window.close(); // libera la página para que hagas clic en el precio
});

// ---------- Ajustes ----------

for (const radio of document.querySelectorAll('input[name="tema"]')) {
  radio.addEventListener('change', async () => {
    if (!radio.checked) return;
    ajustes.tema = radio.value;
    aplicarTema();
    await chrome.storage.local.set({ ajustes });
  });
}

$('mostrar-demo').addEventListener('change', async () => {
  ajustes.mostrarDemo = $('mostrar-demo').checked;
  await chrome.storage.local.set({ ajustes });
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
  ajustes = { tema: 'oscuro', mostrarDemo: false, ...guardados };
  $('mostrar-demo').checked = Boolean(ajustes.mostrarDemo);
  aplicarTema();
}

// ---------- Arranque ----------

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area !== 'local') return;
  if (cambios.estado || cambios.seguidos) pintarTodo();
});

matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (ajustes.tema === 'sistema') aplicarTema(); });

(async () => {
  await cargarAjustes();
  mostrarTab('precios');
})();
