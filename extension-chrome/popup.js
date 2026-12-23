// Price Signal · popup. La lógica de datos vive en background.js; aquí solo se muestra y se pide.
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const fmtExacto = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const porcentaje = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });
const ESTADOS_OFERTA = ['en_oferta', 'minimo_historico'];
const PUNTOS = 30;
const PREFIJO_OFERTA = 'oferta:';
const PREFIJO_SEGUIDO = 'seguido:';
const sinAcentos = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ETIQUETA_ESTADO = { revisar: 'Revisar precio', sin_stock: 'Agotado', error_lectura: 'No se pudo leer' };
const CLASE_ESTADO = { revisar: 'revisar', sin_stock: 'agotado', error_lectura: 'error' };
const TENDENCIA = { bajando: 'Tendencia a la baja', subiendo: 'Tendencia al alza', estable: 'Precio estable' };
let vistos = {}; // ofertas ya abiertas: clave -> precio visto

// Ejemplos: solo si el usuario lo activa y no hay productos. No generan avisos.
const EJEMPLO = [
  { id: 'demo-1', nombre: 'Audífonos de ejemplo', tienda: 'Ejemplo', mejor_precio: 4699, precio_objetivo: 5500, vigente: true, tags: ['audio'], url: null,
    estadisticas: { estado: 'en_oferta', delta_anterior_pct: -6.2 }, serie: [5199, 5050, 4900, 4699] },
  { id: 'demo-2', nombre: 'Consola de ejemplo', tienda: 'Ejemplo', mejor_precio: 11544, precio_objetivo: 8500, vigente: true, tags: ['gaming'], url: null,
    estadisticas: { estado: 'igual', delta_anterior_pct: 0 }, serie: [11544, 11544, 11544, 11544] },
];

const AJUSTES_POR_DEFECTO = { tema: 'oscuro', mostrarDemo: false, frecuenciaHoras: 3, notificarChrome: true };
let ajustes = { ...AJUSTES_POR_DEFECTO };
let filtroTag = null;
let filtroEstado = 'todos';
let dragging = null; // tarjeta que se está arrastrando para reordenar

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

const esNumero = (x) => typeof x === 'number' && Number.isFinite(x);

// Una oferta está sin leer hasta que abres su tarjeta; si cambia su precio, vuelve a contar.
const sinLeer = (clave, precio) => esNumero(precio) && vistos[clave] !== precio;

// Cambio desde la última vez que abriste la tarjeta: verde si bajó, rojo si subió.
function novedadDe(clave, precio, cambio) {
  if (!esNumero(precio) || !(clave in vistos) || vistos[clave] === precio) return '';
  if (!esNumero(cambio) || cambio === 0) return '';
  return cambio < 0 ? 'novedad-baja' : 'novedad-sube';
}

// Marca la oferta como vista y actualiza la tarjeta en su sitio (sin repintar la lista, para no cerrar
// lo que el usuario tiene abierto).
async function marcarLeido(clave, precio, tarjeta) {
  if (!esNumero(precio) || vistos[clave] === precio) return;
  vistos = { ...vistos, [clave]: precio };
  tarjeta?.querySelector('.punto-nuevo')?.remove();
  tarjeta?.classList.remove('novedad-baja', 'novedad-sube');
  await chrome.runtime.sendMessage({ tipo: 'marcar-leido', clave, precio });
}

function cabeceraTarjeta(p, tienda, pendiente, recorte, agarre = null) {
  return el('div', { className: 'tarjeta-cabecera' },
    el('div', { className: 'cabecera-izquierda' },
      agarre,
      recorte ? el('img', { className: 'recorte', src: recorte, alt: 'Vista previa del precio en la tienda', loading: 'lazy' }) : null,
      el('h3', { className: 'titulo', textContent: p.nombre || p.id || 'Producto', title: p.nombre || '' }),
      pendiente ? el('span', { className: 'punto-nuevo', title: 'Sin leer', 'aria-label': 'Sin leer' }) : null),
    tienda ? el('span', { className: 'tienda', textContent: tienda }) : null);
}

// Puntos con fecha para la gráfica. Los seguidos tienen su historial; los publicados, el de historial.json.
const puntosSeguido = (p) => (p.historial || []).filter((h) => esNumero(h.p) && esNumero(h.t)).map((h) => ({ t: h.t, p: h.p }));
function puntosPublicado(p, series) {
  const serie = series[p.id];
  if (Array.isArray(serie) && serie.length) return serie.filter((x) => esNumero(x.p));
  return numeros(p.serie).map((v) => ({ t: null, p: v }));
}

const RANGOS = [
  { id: '30', etiqueta: '30 días', dias: 30 },
  { id: '90', etiqueta: '90 días', dias: 90 },
  { id: '365', etiqueta: '1 año', dias: 365 },
  { id: 'todo', etiqueta: 'Todo', dias: null },
];
const fmtCorto = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 });

function filtrarRango(puntos, dias) {
  if (!dias) return puntos;
  const conFecha = puntos.filter((x) => esNumero(x.t));
  if (!conFecha.length) return puntos; // sin fechas no se puede recortar: se muestran todas
  const limite = Date.now() - dias * 86400000;
  return conFecha.filter((x) => x.t >= limite);
}

// Gráfica grande con eje de precios. El eje X usa la fecha cuando la hay; si no, el orden de las lecturas.
function graficaSvg(puntos) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 300 96');
  svg.setAttribute('class', 'grafica');
  svg.setAttribute('role', 'img');
  const valores = puntos.map((x) => x.p);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const rango = max - min || 1;
  const conFecha = puntos.every((x) => esNumero(x.t));
  const t0 = conFecha ? puntos[0].t : 0;
  const t1 = conFecha ? puntos[puntos.length - 1].t : 1;
  const x = (i) => {
    if (conFecha && t1 > t0) return 46 + ((puntos[i].t - t0) / (t1 - t0)) * 250;
    return 46 + (puntos.length === 1 ? 125 : (i / (puntos.length - 1)) * 250);
  };
  const y = (v) => 8 + (1 - (v - min) / rango) * 72;
  svg.setAttribute('aria-label', `Precios entre ${fmtCorto.format(min)} y ${fmtCorto.format(max)} MXN`);

  const eje = document.createElementNS(NS, 'line');
  eje.setAttribute('class', 'eje');
  eje.setAttribute('x1', '44'); eje.setAttribute('x2', '44'); eje.setAttribute('y1', '4'); eje.setAttribute('y2', '86');
  const textoMax = document.createElementNS(NS, 'text');
  textoMax.setAttribute('x', '0'); textoMax.setAttribute('y', '12'); textoMax.textContent = '$' + fmtCorto.format(max);
  const textoMin = document.createElementNS(NS, 'text');
  textoMin.setAttribute('x', '0'); textoMin.setAttribute('y', '90'); textoMin.textContent = '$' + fmtCorto.format(min);
  svg.append(eje, textoMax, textoMin);

  if (puntos.length === 1) {
    const punto = document.createElementNS(NS, 'circle');
    punto.setAttribute('cx', String(x(0)));
    punto.setAttribute('cy', y(valores[0]).toFixed(1));
    punto.setAttribute('r', '3');
    punto.setAttribute('fill', 'var(--accent)');
    svg.append(punto);
    return svg;
  }
  const trazo = puntos.map((pt, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(pt.p).toFixed(1)}`).join(' ');
  const area = document.createElementNS(NS, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `${trazo} L${x(puntos.length - 1).toFixed(1)} 86 L${x(0).toFixed(1)} 86 Z`);
  const linea = document.createElementNS(NS, 'path');
  linea.setAttribute('class', 'linea');
  linea.setAttribute('d', trazo);
  svg.append(area, linea);
  return svg;
}

// Barra de mínimo a máximo del rango con la posición del precio actual.
function barraRango(puntos) {
  const valores = puntos.map((x) => x.p);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const actual = valores[valores.length - 1];
  const posicion = max === min ? 50 : ((actual - min) / (max - min)) * 100;
  const marcador = el('span', { className: 'rango-marcador', 'aria-hidden': 'true' });
  marcador.style.left = `${Math.max(0, Math.min(100, posicion)).toFixed(1)}%`;
  return el('div', { className: 'rango' },
    el('div', { className: 'rango-cifras num' },
      el('span', { textContent: `Mínimo ${fmtExacto.format(min)}` }),
      el('span', { textContent: `Máximo ${fmtExacto.format(max)}` })),
    el('div', { className: 'rango-barra' }, marcador),
    el('p', { className: 'precio-nota', textContent: `Precio actual: ${Math.round(posicion)} % entre el mínimo y el máximo del rango.` }));
}

// Detalle de la tarjeta: gráfica, rangos de tiempo y barra de mínimo a máximo.
function bloqueDetalle(puntosTodos) {
  let rangoActual = '30';
  const botones = RANGOS.map((r) => el('button', { className: 'chip', type: 'button', textContent: r.etiqueta }));
  const cuerpo = el('div', { className: 'detalle-cuerpo' });
  const pintar = () => {
    const rango = RANGOS.find((r) => r.id === rangoActual);
    RANGOS.forEach((r, i) => botones[i].setAttribute('aria-pressed', String(r.id === rangoActual)));
    const puntos = filtrarRango(puntosTodos, rango.dias);
    if (puntos.length === 0) {
      cuerpo.replaceChildren(el('p', { className: 'vacio-texto', textContent: 'Aún no hay lecturas en este rango.' }));
    } else if (puntos.length === 1) {
      cuerpo.replaceChildren(graficaSvg(puntos), el('p', { className: 'vacio-texto', textContent: 'Solo hay una lectura en este rango.' }));
    } else {
      cuerpo.replaceChildren(graficaSvg(puntos), barraRango(puntos));
    }
  };
  RANGOS.forEach((r, i) => botones[i].addEventListener('click', () => { rangoActual = r.id; pintar(); }));
  pintar();
  return el('div', { className: 'detalle' },
    el('div', { className: 'rangos', role: 'group', 'aria-label': 'Rango de la gráfica' }, ...botones),
    cuerpo);
}

// Abre o cierra el detalle de una tarjeta al pulsar su gráfica.
function alternarDetalle(boton, puntos) {
  const tarjeta = boton.closest('.tarjeta');
  const abierto = tarjeta.querySelector(':scope > .detalle');
  if (abierto) {
    abierto.remove();
    boton.setAttribute('aria-expanded', 'false');
    return;
  }
  const detalle = bloqueDetalle(puntos);
  detalle.addEventListener('click', (evento) => evento.stopPropagation()); // no cuenta como "leída"
  tarjeta.querySelector(':scope > .precio-fila').after(detalle);
  boton.setAttribute('aria-expanded', 'true');
}

function botonGrafica(valores, puntos) {
  const boton = el('button', { className: 'grafica-btn', type: 'button', title: 'Ver historial de precios',
    'aria-label': 'Ver historial de precios', 'aria-expanded': 'false' }, sparkSvg(valores));
  boton.addEventListener('click', (evento) => {
    evento.stopPropagation();
    alternarDetalle(boton, puntos);
  });
  return boton;
}

function tarjetaSeguida(p) {
  const puntos = puntosSeguido(p);
  const serie = seguidoSerie(p);
  const tienePrecioActual = esNumero(p.precio);
  const objetivoCumplido = seguidoEnObjetivo(p);
  const minimo = seguidoEsMinimo(p);
  const enlace = urlSegura(p.url);
  const clave = PREFIJO_SEGUIDO + p.id;
  const pendiente = objetivoCumplido && sinLeer(clave, p.precio);
  const novedad = novedadDe(clave, p.precio, seguidoCambio(p));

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

  const revisar = el('button', { className: 'btn btn-secundario btn-pequeno', type: 'button', textContent: 'Revisar', title: 'Leer el precio ahora' });
  revisar.addEventListener('click', async (evento) => {
    evento.stopPropagation();
    revisar.disabled = true;
    revisar.textContent = 'Revisando…';
    try {
      await chrome.runtime.sendMessage({ tipo: 'revisar-uno', id: p.id });
    } catch {
      aviso('aviso-precios', 'No pudimos revisar este producto. Intenta más tarde.');
    }
    pintarTodo();
  });

  const quitar = el('button', { className: 'btn btn-fantasma btn-peligro btn-pequeno', type: 'button', textContent: 'Quitar', title: 'Dejar de seguir' });
  quitar.addEventListener('click', async (evento) => {
    evento.stopPropagation();
    await chrome.runtime.sendMessage({ tipo: 'quitar-seguido', id: p.id });
    pintarTodo();
  });

  // Asa de arrastre: solo aquí se puede arrastrar, así el campo de objetivo sigue funcionando.
  const agarre = el('span', { className: 'agarre', draggable: true, title: 'Arrastra para reordenar', 'aria-label': 'Arrastra para reordenar', textContent: '⠿' });

  const tarjeta = el('li', { className: 'tarjeta' + (minimo ? ' minimo' : objetivoCumplido ? ' en-oferta' : '') + (novedad ? ' ' + novedad : ''), 'data-id': p.id },
    cabeceraTarjeta(p, p.tienda || '', pendiente, p.recorte, agarre),
    el('div', { className: 'precio-fila' },
      el('div', { className: 'precio-bloque' },
        el('span', { className: 'precio num' }, tienePrecioActual ? fmtExacto.format(p.precio) : 'Sin precio'),
        tienePrecioActual ? insigniaCambio(seguidoCambio(p), minimo) : null),
      botonGrafica(serie, puntos)),
    tienePrecioActual && p.objetivo ? bloqueObjetivo(p.precio, p.objetivo) : null,
    etiquetasDe(p),
    p.error ? el('p', { className: 'error-tarjeta', textContent: p.error }) : null,
    el('div', { className: 'pie-tarjeta' },
      el('div', { className: 'acciones-tarjeta' },
        campo,
        enlace ? el('a', { className: 'enlace-tienda', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' }) : null),
      el('div', { className: 'acciones-derecha' }, revisar, quitar)));

  agarre.addEventListener('dragstart', (evento) => {
    dragging = tarjeta;
    evento.dataTransfer.effectAllowed = 'move';
    evento.dataTransfer.setData('text/plain', p.id);
    tarjeta.classList.add('arrastrando');
  });
  agarre.addEventListener('dragend', () => {
    tarjeta.classList.remove('arrastrando');
    limpiarIndicador();
    dragging = null; // si no se soltó sobre la lista, nada cambia
  });
  tarjeta.addEventListener('click', () => marcarLeido(clave, p.precio, tarjeta));
  return tarjeta;
}

function tarjetaPublicada(p, series, demo = false) {
  const minimo = publicadoEsMinimo(p);
  const oferta = publicadoEnOferta(p);
  const precio = tienePrecio(p) ? p.mejor_precio : null;
  const objetivo = Number(p.precio_objetivo) || 0;
  const puntos = puntosPublicado(p, series);
  const valores = puntos.slice(-PUNTOS).map((x) => x.p);
  const enlace = demo ? null : urlSegura(p.url ?? '');
  const cambio = p.estadisticas?.delta_anterior_pct;
  const estado = p.estadisticas?.estado;
  const clave = PREFIJO_OFERTA + p.id;
  const pendiente = !demo && oferta && precio !== null && sinLeer(clave, precio);
  const novedad = demo ? '' : novedadDe(clave, precio, cambio);

  const notas = [ETIQUETA_ESTADO[estado], p.vigente === false ? 'Dato anterior' : null].filter(Boolean);
  if (!notas.length && TENDENCIA[p.estadisticas?.tendencia]) notas.push(TENDENCIA[p.estadisticas.tendencia]);
  const clase = CLASE_ESTADO[estado] || '';

  const otras = (Array.isArray(p.top_3_tiendas) ? p.top_3_tiendas : [])
    .filter((t) => t && t.tienda !== p.tienda && esNumero(t.precio)).slice(0, 2);

  const tarjeta = el('li', { className: 'tarjeta' + (minimo ? ' minimo' : oferta ? ' en-oferta' : '') + (demo ? ' demo' : '') + (novedad ? ' ' + novedad : ''), 'data-id': p.id },
    cabeceraTarjeta(p, p.tienda || '', pendiente, null),
    el('div', { className: 'precio-fila' },
      el('div', { className: 'precio-bloque' },
        el('span', { className: 'precio num' }, precio === null ? 'Sin precio' : fmtExacto.format(precio)),
        precio !== null ? insigniaCambio(typeof cambio === 'number' ? cambio : null, minimo) : null,
        notas.length ? el('div', { className: 'notas' }, ...notas.map((texto) => el('span', { className: `precio-nota ${clase}`.trim(), textContent: texto }))) : null),
      demo ? sparkSvg(valores) : botonGrafica(valores, puntos)),
    precio !== null && objetivo ? bloqueObjetivo(precio, objetivo) : null,
    otras.length ? el('p', { className: 'tiendas-tarjeta', textContent: 'Otras tiendas: ' + otras.map((t) => `${t.tienda} ${fmtExacto.format(t.precio)}`).join(' · ') }) : null,
    etiquetasDe(p),
    enlace ? el('div', { className: 'pie-tarjeta' }, el('span'),
      el('a', { className: 'enlace-tienda', href: enlace, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ir a la tienda' })) : null);
  if (!demo) tarjeta.addEventListener('click', () => marcarLeido(clave, precio, tarjeta));
  return tarjeta;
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

const textoBusqueda = () => sinAcentos($('buscar-lista').value.trim());
const coincideBusqueda = (p) => {
  const q = textoBusqueda();
  return !q || sinAcentos([p.nombre, p.id, p.tienda, ...(p.tags || [])].join(' ')).includes(q);
};

// Mostrar: filtra por el estado del producto. Se combina con la etiqueta y la búsqueda.
function coincideEstado(p, seguido) {
  const cambio = seguido ? seguidoCambio(p) : p.estadisticas?.delta_anterior_pct;
  switch (filtroEstado) {
    case 'bajaron': return esNumero(cambio) && cambio < 0;
    case 'objetivo': return seguido ? seguidoEnObjetivo(p) : publicadoEnOferta(p);
    case 'minimo': return seguido ? seguidoEsMinimo(p) : publicadoEsMinimo(p);
    case 'problemas': return seguido
      ? Boolean(p.error)
      : ['revisar', 'sin_stock', 'error_lectura'].includes(p.estadisticas?.estado) || p.vigente === false;
    default: return true;
  }
}

// Orden: los valores vacíos siempre van al final. "Orden personalizado" respeta el arrastre.
const CRITERIOS = { ahorro: ['ahorro', -1], 'precio-asc': ['precio', 1], 'precio-desc': ['precio', -1], cambio: ['cambio', 1], nombre: ['nombre', 1] };

function valoresOrden(p, seguido) {
  const precio = seguido ? p.precio : p.mejor_precio;
  const objetivo = Number(seguido ? p.objetivo : p.precio_objetivo) || 0;
  const numero = esNumero(precio) ? precio : null;
  const cambio = seguido ? seguidoCambio(p) : p.estadisticas?.delta_anterior_pct;
  return {
    precio: numero,
    ahorro: numero !== null && objetivo ? (objetivo - numero) / objetivo : null,
    cambio: esNumero(cambio) ? cambio : null,
    nombre: sinAcentos(p.nombre || p.id || ''),
  };
}

function ordenar(lista, seguido) {
  const modo = $('ordenar').value;
  if (modo === 'manual') return lista.slice();
  const [campo, sentido] = CRITERIOS[modo] || CRITERIOS.ahorro;
  return lista
    .map((p) => ({ p, v: valoresOrden(p, seguido) }))
    .sort((a, b) => {
      const x = a.v[campo];
      const y = b.v[campo];
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sentido;
    })
    .map((e) => e.p);
}

async function pintarTodo() {
  const { estado, seguidos = [], vistos: guardados = {} } = await chrome.storage.local.get(['estado', 'seguidos', 'vistos']);
  vistos = guardados;
  const publicados = Array.isArray(estado?.datos?.productos)
    ? estado.datos.productos.filter((p) => p && typeof p === 'object')
    : [];
  const series = estado?.series || {};

  const etiquetas = [...new Set([...seguidos, ...publicados].flatMap((p) => (p.tags || []).filter((t) => typeof t === 'string')))].sort();
  pintarFiltros(etiquetas);

  const visible = (p, seguido) => coincideFiltro(p) && coincideBusqueda(p) && coincideEstado(p, seguido);
  const seguidosVisibles = ordenar(seguidos.filter((p) => visible(p, true)), true);
  const publicadosVisibles = ordenar(publicados.filter((p) => visible(p, false)), false);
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
  $('exportar').disabled = seguidos.length + publicados.length === 0;

  const filtrando = Boolean(filtroTag) || textoBusqueda() !== '' || filtroEstado !== 'todos';
  if (filtrando && seguidosVisibles.length + publicadosVisibles.length === 0) {
    aviso('aviso-precios', filtroTag ? `Ningún producto tiene la etiqueta #${filtroTag}.` : 'Ningún producto coincide con los filtros.');
  } else {
    aviso('aviso-precios', '');
  }

  $('actualizado').textContent = estado?.revisadoEn ? `Revisado ${hace(estado.revisadoEn)}` : 'Sin revisar todavía';
  aviso('estado-publicados', estado?.error ? `No pudimos actualizar la lista: ${estado.error}` : '');
}

// ---------- Exportar CSV ----------

const celdaCsv = (valor) => {
  const texto = valor === null || valor === undefined ? '' : String(valor);
  return /[",;\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

function estadoSeguido(p) {
  if (p.error) return 'error_lectura';
  if (seguidoEsMinimo(p)) return 'minimo_historico';
  if (seguidoEnObjetivo(p)) return 'en_oferta';
  return 'seguido';
}

function filasCsv(seguidos, publicados, revisadoUtc) {
  const filas = [['origen', 'nombre', 'tienda', 'precio_actual', 'precio_objetivo', 'estado', 'url', 'etiquetas', 'revisado_utc']];
  for (const p of seguidos) {
    const revisado = p.revisadoEn ? new Date(p.revisadoEn).toISOString() : '';
    filas.push(['seguido', p.nombre, p.tienda, p.precio, p.objetivo, estadoSeguido(p), p.url, (p.tags || []).join(' '), revisado]);
  }
  for (const p of publicados) {
    filas.push(['publicado', p.nombre, p.tienda, p.mejor_precio, p.precio_objetivo, p.estadisticas?.estado || '', p.url, (p.tags || []).join(' '), revisadoUtc]);
  }
  return filas.map((fila) => fila.map(celdaCsv).join(',')).join('\r\n');
}

$('exportar').addEventListener('click', async () => {
  const { estado, seguidos = [] } = await chrome.storage.local.get(['estado', 'seguidos']);
  const publicados = (Array.isArray(estado?.datos?.productos) ? estado.datos.productos : []).filter((p) => p && typeof p === 'object');
  if (!seguidos.length && !publicados.length) return aviso('aviso-precios', 'No hay productos para exportar.');
  const revisado = estado?.revisadoEn ? new Date(estado.revisadoEn).toISOString() : '';
  // BOM para que Excel reconozca los acentos.
  const blob = new Blob(['\uFEFF' + filasCsv(seguidos, publicados, revisado)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const enlace = el('a', { href: url, download: `price-signal-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  aviso('aviso-precios', 'CSV exportado.', 'ok');
});

// ---------- Búsqueda y orden ----------

$('buscar-lista').addEventListener('input', pintarTodo);
$('ordenar').addEventListener('change', pintarTodo);
$('estado-filtro').addEventListener('change', () => { filtroEstado = $('estado-filtro').value; pintarTodo(); });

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

$('frecuencia').addEventListener('change', async () => {
  ajustes.frecuenciaHoras = Number($('frecuencia').value);
  await chrome.storage.local.set({ ajustes });
  aviso('aviso-ajustes', ajustes.frecuenciaHoras ? 'Listo. Revisaremos tus productos con esa frecuencia.' : 'Listo. Revisaremos tus productos solo cuando pulses Revisar.', 'ok');
});

$('notificar').addEventListener('change', async () => {
  ajustes.notificarChrome = $('notificar').checked;
  await chrome.storage.local.set({ ajustes });
});

$('reiniciar').addEventListener('click', async () => {
  if (!confirm('¿Reiniciar el historial de tus productos? Se conserva la lista y el precio actual.')) return;
  await chrome.runtime.sendMessage({ tipo: 'reiniciar-historial' });
  aviso('aviso-ajustes', 'Historiales reiniciados.', 'ok');
  pintarTodo();
});

$('borrar').addEventListener('click', async () => {
  if (!confirm('¿Borrar los productos que sigues y sus avisos? Esto no se puede deshacer.')) return;
  await chrome.storage.local.remove(['seguidos', 'notificados', 'vistos']);
  aviso('aviso-ajustes', 'Productos borrados.', 'ok');
  pintarTodo();
});

async function cargarAjustes() {
  const { ajustes: guardados = {} } = await chrome.storage.local.get('ajustes');
  ajustes = { ...AJUSTES_POR_DEFECTO, ...guardados };
  $('mostrar-demo').checked = Boolean(ajustes.mostrarDemo);
  $('notificar').checked = ajustes.notificarChrome !== false;
  $('frecuencia').value = String(ajustes.frecuenciaHoras);
  aplicarTema();
}

// ---------- Arrastrar para reordenar ----------
// Durante el arrastre solo se marca dónde caerá la tarjeta. El orden cambia al soltar: mover la tarjeta
// que se arrastra en medio del arrastre hace que el navegador cancele la operación.

let destinoSoltar = null; // { tarjeta, antes }

function limpiarIndicador() {
  document.querySelectorAll('.soltar-antes, .soltar-despues').forEach((n) => n.classList.remove('soltar-antes', 'soltar-despues'));
  destinoSoltar = null;
}

$('seguidos').addEventListener('dragover', (evento) => {
  if (!dragging) return;
  evento.preventDefault();
  evento.dataTransfer.dropEffect = 'move';
  const destino = evento.target.closest('li[data-id]');
  if (!destino || destino === dragging) { limpiarIndicador(); return; }
  const r = destino.getBoundingClientRect();
  const antes = evento.clientY < r.top + r.height / 2;
  if (destinoSoltar?.tarjeta === destino && destinoSoltar.antes === antes) return;
  limpiarIndicador();
  destino.classList.add(antes ? 'soltar-antes' : 'soltar-despues');
  destinoSoltar = { tarjeta: destino, antes };
});

$('seguidos').addEventListener('drop', async (evento) => {
  if (!dragging) return;
  evento.preventDefault();
  const origen = dragging;
  const destino = destinoSoltar;
  limpiarIndicador();
  dragging = null;
  if (destino) destino.tarjeta.parentNode.insertBefore(origen, destino.antes ? destino.tarjeta : destino.tarjeta.nextSibling);
  const ids = [...$('seguidos').querySelectorAll('li[data-id]')].map((li) => li.dataset.id);
  $('ordenar').value = 'manual';
  await chrome.runtime.sendMessage({ tipo: 'reordenar', ids });
  pintarTodo();
});


// ---------- Arranque ----------

chrome.storage.onChanged.addListener((cambios, area) => {
  if (area !== 'local') return;
  // Las lecturas ("vistos") actualizan su tarjeta en el momento; la insignia la calcula el service worker.
  if (cambios.estado || cambios.seguidos) pintarTodo();
});

matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (ajustes.tema === 'sistema') aplicarTema(); });

(async () => {
  await cargarAjustes();
  mostrarTab('precios');
})();
