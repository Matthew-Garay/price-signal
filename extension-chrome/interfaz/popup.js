// Price Signal · interfaz/popup.js
// Ventana de la barra de herramientas: watchlist, detalle de un producto, captura y alta.
// Es un módulo ES. Lo puro (historial, monedas, exportación) se importa de datos/ y extraccion/. Todo lo que necesita
// red o almacenamiento pasa por el service worker con mensajes ({ tipo, ... }).
// Textos: el idioma elegido en ajustes (interfaz/textos.js, carpeta _locales). Todo texto que viene de una tienda se
// escribe con textContent; no hay innerHTML.

import { valorEn, MS_MINUTO, MS_DIA } from '../datos/historial.js';
import { csvTienda, nombreArchivo, BOM_UTF8 } from '../datos/exportar.js';
import { clavePagina } from '../datos/direccion.js';
import { DECIMALES_POR_MONEDA, aTexto } from '../extraccion/moneda.js';
import { convertirMinor } from '../extraccion/moneda-cambio.js';
import { resumenMetricas, VENTANA_DIAS } from '../datos/metricas.js';
import { cargarMensajes, crearT } from './textos.js';
import { recargarSiCambio } from './recarga.js';

// Estado de textos: se llena al arrancar (cargarIdioma). Hasta entonces T devuelve la clave.
const estadoTextos = { t: null, idioma: 'es' };

const RANGOS = [
  { clave: '30', dias: 30, etiqueta: 'rango_30' },
  { clave: '90', dias: 90, etiqueta: 'rango_90' },
  { clave: '365', dias: 365, etiqueta: 'rango_1a' },
  { clave: 'todo', dias: null, etiqueta: 'rango_todo' },
];
const INTERVALOS = [60, 180, 360, 720, 1440, 4320, 7200];
const ETIQUETA_INTERVALO = {
  60: 'int_1h', 180: 'int_3h', 360: 'int_6h', 720: 'int_12h', 1440: 'int_24h', 4320: 'int_3d', 7200: 'int_5d',
};
const REARMES = [0, 60, 360, 1440];
const ETIQUETA_REARME = { 0: 'rearme_una', 60: 'rearme_1h', 360: 'rearme_6h', 1440: 'rearme_24h' };
const ESTADOS_ALERTA = ['bloqueado', 'error', 'sin permiso', 'sin coincidencia', 'moneda distinta'];
const BUSQUEDAS = [
  { id: 'ml', nombre: 'Mercado Libre', url: (q) => `https://listado.mercadolibre.com.mx/${encodeURIComponent(q).replace(/%20/g, '-')}` },
  { id: 'amazon', nombre: 'Amazon MX', url: (q) => `https://www.amazon.com.mx/s?k=${encodeURIComponent(q)}` },
  { id: 'cyber', nombre: 'Cyberpuerta', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:cyberpuerta.mx ${q}`)}` },
  { id: 'ddtech', nombre: 'DDTech', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:ddtech.mx ${q}`)}` },
  { id: 'liverpool', nombre: 'Liverpool', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:liverpool.com.mx ${q}`)}` },
  { id: 'gshop', nombre: 'Google Shopping', url: (q) => `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(q)}` },
];

const estado = {
  tema: 'claro',
  productos: [],
  ajustes: {},
  tasas: null,
  filtros: { texto: '', tienda: '', etiqueta: '', estado: 'todos', oferta: false },
  orden: 'manual',
  detalleId: null,
  metricas: null,
  rango: '30',
  tiendaIdx: 0,
  editando: false,
  buscando: false,
  confirmarEliminar: false,
  revisando: new Set(),
  arrastrando: null,
  capturas: [],
  vincularA: null,
  fusion: null,
};

// ---------- Utilidades ----------

const $ = (selector, raiz = document) => raiz.querySelector(selector);
const $$ = (selector, raiz = document) => [...raiz.querySelectorAll(selector)];

// Texto en el idioma elegido, con sustitución de {nombre}. Si falta la clave, se muestra la clave.
function T(clave, variables = {}) {
  return estadoTextos.t ? estadoTextos.t(clave, variables) : clave;
}

const idioma = () => estadoTextos.idioma;
const decimalesDe = (moneda) => DECIMALES_POR_MONEDA[moneda || 'MXN'] ?? 2;

// Crea nodos sin innerHTML. props: class, text, on (eventos), attrs, y cualquier atributo.
function el(tag, props = {}, hijos = []) {
  const nodo = document.createElement(tag);
  for (const [clave, valor] of Object.entries(props)) {
    if (valor === undefined || valor === null || valor === false) continue;
    if (clave === 'class') nodo.className = valor;
    else if (clave === 'text') nodo.textContent = valor;
    else if (clave === 'on') for (const [evento, funcion] of Object.entries(valor)) nodo.addEventListener(evento, funcion);
    else if (clave === 'attrs') for (const [a, b] of Object.entries(valor)) nodo.setAttribute(a, String(b));
    else nodo.setAttribute(clave, valor === true ? '' : String(valor));
  }
  for (const hijo of [].concat(hijos)) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    nodo.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return nodo;
}

function svgEl(tag, atributos = {}) {
  const nodo = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [clave, valor] of Object.entries(atributos)) nodo.setAttribute(clave, String(valor));
  return nodo;
}

const normal = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const comparar = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
const claveEstado = (estadoTexto) => String(estadoTexto).replace(/ /g, '_');

function dinero(minor, moneda) {
  if (minor === -1) return T('agotado');
  if (minor === null || minor === undefined) return '—';
  const decimales = decimalesDe(moneda);
  return new Intl.NumberFormat(idioma(), {
    style: 'currency',
    currency: moneda || 'MXN',
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(minor / 10 ** decimales);
}

function porcentaje(valor) {
  return new Intl.NumberFormat(idioma(), { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(valor) + '%';
}

const fecha = (ms) => new Date(ms).toLocaleDateString(idioma(), { day: 'numeric', month: 'short' });

function anHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function urlOrigen(url) {
  try {
    const destino = new URL(url);
    return destino.protocol === 'https:' ? destino.origin : null;
  } catch {
    return null;
  }
}

// "1,299.50", "1.299,50" o "4699": devuelve número, null si está vacío o NaN si no es un número válido.
function leerNumero(texto) {
  let s = String(texto ?? '').trim().replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const numero = Number(s);
  return Number.isFinite(numero) && numero >= 0 ? numero : Number.NaN;
}

const listas = (texto) => String(texto ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const enlace = el('a', { href: url, download: nombre });
  document.body.append(enlace);
  enlace.click();
  setTimeout(() => {
    enlace.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

let temporizadorAviso = null;
function aviso(texto, tipo = 'ok') {
  const nodo = $('#aviso');
  nodo.textContent = texto;
  nodo.dataset.tipo = tipo;
  nodo.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => {
    nodo.hidden = true;
  }, 3200);
}

async function enviar(mensaje) {
  try {
    const respuesta = await chrome.runtime.sendMessage(mensaje);
    return respuesta ?? { ok: false, motivo: T('sin_respuesta') };
  } catch (error) {
    return { ok: false, motivo: String(error?.message ?? error) };
  }
}

// ---------- Datos derivados ----------

function mejorDe(producto) {
  return producto.tiendas
    .filter((t) => t.ultimo && t.ultimo.minor > 0)
    .reduce((mejor, t) => (!mejor || t.ultimo.minor < mejor.ultimo.minor ? t : mejor), null);
}

const agotadoDe = (producto) => !mejorDe(producto) && producto.tiendas.some((t) => t.ultimo?.minor === -1);

const enOferta = (producto) => {
  const mejor = mejorDe(producto);
  return producto.objetivo != null && !!mejor && mejor.ultimo.minor <= producto.objetivo;
};

// Cambio porcentual entre las dos últimas lecturas válidas de una tienda.
function variacionDe(tienda) {
  if (!tienda) return null;
  const valores = tienda.serie.map(([, v]) => v).filter((v) => v > 0);
  if (valores.length < 2) return null;
  const anterior = valores[valores.length - 2];
  const actual = valores[valores.length - 1];
  return ((actual - anterior) / anterior) * 100;
}

function minimoEnVentana(serie, dias) {
  const inicio = Date.now() - dias * MS_DIA;
  const base = valorEn(serie, inicio);
  const valores = serie.filter(([t]) => t * MS_MINUTO >= inicio).map(([, v]) => v);
  if (base !== undefined) valores.push(base);
  const validos = valores.filter((v) => v > 0);
  return validos.length ? Math.min(...validos) : null;
}

// Mínimo de 30 días: solo si hay al menos dos lecturas válidas que comparar.
function enMinimo30(producto) {
  const mejor = mejorDe(producto);
  if (!mejor || mejor.serie.filter(([, v]) => v > 0).length < 2) return false;
  return minimoEnVentana(mejor.serie, 30) === mejor.ultimo.minor;
}

// ---------- Watchlist ----------

function renderResumen() {
  $('#cifra-vigilados').textContent = String(estado.productos.length);
  $('#cifra-oferta').textContent = String(estado.productos.filter(enOferta).length);
  $('#cifra-minimo').textContent = String(estado.productos.filter(enMinimo30).length);
  renderMetricas();
}

// Un selector CSS válido no tiene que existir en esta página: solo se revisa la sintaxis.
function selectorCssValido(selector) {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
}

// ---------- Métricas ----------

// Barras horizontales: el ancho es proporcional al mayor valor. La cifra va en texto, no solo en la barra.
function seccionBarras(titulo, filas) {
  const maximo = Math.max(1, ...filas.map((fila) => fila.valor));
  return el('section', { class: 'bloque metrica' }, [
    el('h3', { text: titulo }),
    ...filas.map((fila) => el('div', { class: 'fila-barra' }, [
      el('span', { class: 'barra-etiqueta', text: fila.etiqueta }),
      el('span', { class: 'barra-pista' }, [
        el('span', {
          class: `barra-valor ${fila.clase ?? ''}`.trim(),
          style: `width: ${((fila.valor / maximo) * 100).toFixed(1)}%`,
        }),
      ]),
      el('span', { class: 'barra-cifra', text: String(fila.valor) }),
    ])),
  ]);
}

function seccionBajas(bajas) {
  const filas = bajas.length === 0
    ? [el('p', { class: 'texto-suave pequeno', text: T('met_sin_bajas') })]
    : bajas.map((baja) => el('div', { class: 'fila-baja' }, [
      el('span', { class: 'baja-nombre', text: baja.nombre || baja.host }),
      el('span', { class: 'baja-precio', text: dinero(baja.actual, baja.moneda) }),
      el('span', { class: 'baja-cambio bajo', text: porcentaje(baja.porcentaje) }),
    ]));
  return el('section', { class: 'bloque metrica' }, [el('h3', { text: T('met_bajas') }), ...filas]);
}

// Cifras y gráficas de la watchlist. Solo usa lo que ya está en pantalla: los productos cargados.
function renderMetricas() {
  const resumen = resumenMetricas(estado.productos, Date.now(), VENTANA_DIAS);
  $('#met-ventana').textContent = T('met_ventana', { dias: String(resumen.dias) });
  $('#met-productos').textContent = String(resumen.productos);
  $('#met-tiendas').textContent = String(resumen.tiendas);
  $('#met-movidas').textContent = String(resumen.movimiento.subio + resumen.movimiento.bajo);
  const contenido = $('#metricas-contenido');
  if (resumen.tiendas === 0) {
    contenido.replaceChildren(el('p', { class: 'texto-suave pequeno', text: T('met_vacio') }));
    return;
  }
  const movimiento = resumen.movimiento;
  contenido.replaceChildren(
    seccionBarras(T('met_estados'), resumen.estados.map((estadoTienda) => ({
      etiqueta: T(`est_${claveEstado(estadoTienda.estado)}`),
      valor: estadoTienda.cuenta,
    }))),
    seccionBarras(T('met_movimiento'), [
      { etiqueta: T('met_subio'), valor: movimiento.subio, clase: 'subio' },
      { etiqueta: T('met_bajo'), valor: movimiento.bajo, clase: 'bajo' },
      { etiqueta: T('met_igual'), valor: movimiento.igual },
      { etiqueta: T('met_sin_datos'), valor: movimiento.sinDatos },
    ]),
    seccionBajas(resumen.bajas),
  );
}

function llenarSelect(select, valores, actual, textoTodas, prefijo = '') {
  select.replaceChildren(
    el('option', { value: '', text: textoTodas }),
    ...valores.map((valor) => el('option', { value: valor, text: prefijo + valor })),
  );
  select.value = valores.includes(actual) ? actual : '';
}

function renderFiltros() {
  const tiendas = [...new Set(estado.productos.flatMap((p) => p.tiendas.map((t) => t.host)))].sort();
  const etiquetas = [...new Set(estado.productos.flatMap((p) => p.tags))].sort();
  llenarSelect($('#filtro-tienda'), tiendas, estado.filtros.tienda, T('filtro_todas_tiendas'));
  llenarSelect($('#filtro-etiqueta'), etiquetas, estado.filtros.etiqueta, T('filtro_todas_etiquetas'), '#');
  estado.filtros.tienda = $('#filtro-tienda').value;
  estado.filtros.etiqueta = $('#filtro-etiqueta').value;
}

function visibles() {
  const f = estado.filtros;
  const texto = normal(f.texto);
  const lista = estado.productos.filter((p) => {
    if (texto && !normal([p.nombre, ...p.tags, ...p.tiendas.map((t) => t.host)].join(' ')).includes(texto)) return false;
    if (f.tienda && !p.tiendas.some((t) => t.host === f.tienda)) return false;
    if (f.etiqueta && !p.tags.includes(f.etiqueta)) return false;
    if (f.estado !== 'todos') {
      const variacion = variacionDe(mejorDe(p));
      const coincide = f.estado === 'cambiados' ? variacion !== null && variacion !== 0
        : f.estado === 'bajo' ? variacion !== null && variacion < 0
          : variacion !== null && variacion > 0;
      if (!coincide) return false;
    }
    if (f.oferta && !enOferta(p)) return false;
    return true;
  });
  const precioDe = (p) => mejorDe(p)?.ultimo.minor ?? Number.POSITIVE_INFINITY;
  const orden = {
    manual: (a, b) => a.orden - b.orden,
    nombre: (a, b) => (a.nombre || '').localeCompare(b.nombre || '', idioma()),
    precio: (a, b) => comparar(precioDe(a), precioDe(b)),
    cambio: (a, b) => comparar(variacionDe(mejorDe(a)) ?? 0, variacionDe(mejorDe(b)) ?? 0),
    actualizado: (a, b) => (b.actualizado ?? 0) - (a.actualizado ?? 0),
  };
  return lista.sort(orden[estado.orden] ?? orden.manual);
}

function fila(p) {
  const mejor = mejorDe(p);
  const variacion = variacionDe(mejor);
  const clases = ['fila'];
  if (p.cambio && !p.visto) clases.push(p.cambio.tipo === 'bajo' ? 'destacada-bajo' : 'destacada-subio');
  if (estado.revisando.has(p.id)) clases.push('cargando');
  const precioTexto = mejor ? dinero(mejor.ultimo.minor, p.moneda) : agotadoDe(p) ? T('agotado') : T('sin_precio');
  const titulo = p.nombre || p.tiendas[0].host;
  const miniatura = el('div', { class: 'miniatura' }, p.imagen
    ? el('img', { src: p.imagen, alt: '', loading: 'lazy' })
    : titulo.charAt(0).toUpperCase());

  const nodo = el('article', {
    class: clases.join(' '),
    'data-id': p.id,
    tabindex: '0',
    role: 'button',
    draggable: estado.orden === 'manual' ? 'true' : 'false',
    'aria-label': titulo,
  }, [
    miniatura,
    el('div', { class: 'fila-texto' }, [
      el('h3', { text: titulo }),
      el('p', { class: 'host', text: [...new Set(p.tiendas.map((t) => t.host))].join(' · ') }),
      p.tags.length ? el('div', { class: 'etiquetas' }, p.tags.map((tag) => el('span', { class: 'etiqueta', text: '#' + tag }))) : null,
    ]),
    el('div', { class: 'fila-precio' }, [
      el('span', { class: 'precio', text: precioTexto }),
      variacion !== null && variacion !== 0
        ? el('span', { class: `variacion ${variacion < 0 ? 'bajo' : 'subio'}`, text: porcentaje(variacion) })
        : null,
      enOferta(p) ? el('span', { class: 'marca-objetivo', text: T('en_objetivo') }) : null,
    ]),
  ]);

  nodo.addEventListener('click', () => abrirDetalle(p.id));
  nodo.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' || evento.key === ' ') {
      evento.preventDefault();
      abrirDetalle(p.id);
    }
  });
  nodo.addEventListener('mouseenter', () => mostrarVistaPrevia(p.imagen, nodo));
  nodo.addEventListener('mouseleave', ocultarVistaPrevia);
  return nodo;
}

function renderLista() {
  void renderSugerencias();
  renderResumen();
  renderFiltros();
  const hayProductos = estado.productos.length > 0;
  $('#cifras').hidden = !hayProductos;
  $('#busqueda').hidden = !hayProductos;
  $('#vacio').hidden = hayProductos;
  const lista = visibles();
  $('#sin-resultados').hidden = !hayProductos || lista.length > 0;
  $('#lista').replaceChildren(...lista.map(fila));
}

function mostrarVistaPrevia(url, ancla) {
  if (!url) return;
  const vista = $('#vista-previa');
  const imagen = $('img', vista);
  imagen.onerror = () => {
    vista.hidden = true;
  };
  imagen.src = url;
  const caja = ancla.getBoundingClientRect();
  vista.style.left = `${Math.max(8, Math.min(window.innerWidth - 136, caja.right - 130))}px`;
  vista.style.top = `${Math.max(8, Math.min(window.innerHeight - 136, caja.top - 40))}px`;
  vista.hidden = false;
}

function ocultarVistaPrevia() {
  $('#vista-previa').hidden = true;
}

// Arrastrar para reordenar, solo con el orden manual.
const listaNodo = $('#lista');

function filaBajo(y) {
  const candidatas = [...listaNodo.querySelectorAll('.fila:not(.arrastrando)')];
  return candidatas.find((nodo) => {
    const caja = nodo.getBoundingClientRect();
    return y < caja.top + caja.height / 2;
  }) ?? null;
}

async function guardarOrdenVisible() {
  const idsVisibles = [...listaNodo.querySelectorAll('.fila')].map((nodo) => nodo.dataset.id);
  const conjunto = new Set(idsVisibles);
  const todos = [...estado.productos].sort((a, b) => a.orden - b.orden).map((p) => p.id);
  let posicion = 0;
  const completo = todos.map((id) => (conjunto.has(id) ? idsVisibles[posicion++] : id));
  const respuesta = await enviar({ tipo: 'ordenar', ids: completo });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  completo.forEach((id, indice) => {
    const producto = estado.productos.find((p) => p.id === id);
    if (producto) producto.orden = indice;
  });
}

listaNodo.addEventListener('dragstart', (evento) => {
  const nodo = evento.target.closest('.fila');
  if (!nodo || estado.orden !== 'manual') return;
  estado.arrastrando = nodo;
  nodo.classList.add('arrastrando');
  evento.dataTransfer.effectAllowed = 'move';
  evento.dataTransfer.setData('text/plain', nodo.dataset.id);
});

listaNodo.addEventListener('dragover', (evento) => {
  if (!estado.arrastrando) return;
  evento.preventDefault();
  const despues = filaBajo(evento.clientY);
  if (despues) listaNodo.insertBefore(estado.arrastrando, despues);
  else listaNodo.appendChild(estado.arrastrando);
});

listaNodo.addEventListener('drop', (evento) => {
  if (!estado.arrastrando) return;
  evento.preventDefault();
  void guardarOrdenVisible();
});

listaNodo.addEventListener('dragend', () => {
  if (estado.arrastrando) estado.arrastrando.classList.remove('arrastrando');
  estado.arrastrando = null;
});

// ---------- Sugerencias al navegar ----------

// Páginas que parecen un producto que ya sigues y que todavía no están en la lista.
function sugerenciasVigentes(sugerencias) {
  const seguidas = new Set(estado.productos.flatMap((p) => p.tiendas.map((t) => clavePagina(t.url))));
  return sugerencias.filter((s) => estado.productos.some((p) => p.id === s.productoId) && !seguidas.has(clavePagina(s.url)));
}

async function renderSugerencias() {
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const vigentes = sugerenciasVigentes(sugerencias);
  $('#sugerencias').hidden = vigentes.length === 0;
  if (!vigentes.length) return;
  const s = vigentes[0];
  $('#sugerencia-texto').textContent = T('sugerencia_texto', {
    producto: s.productoNombre,
    tienda: anHost(s.url),
    precio: dinero(s.precio.minor, s.precio.moneda),
  });
}

async function quitarSugerencia(url) {
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  await chrome.storage.session.set({ sugerencias: sugerencias.filter((s) => s.url !== url) });
  await enviar({ tipo: 'insignia' });
}

async function vincularSugerencia() {
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const s = sugerenciasVigentes(sugerencias)[0];
  if (!s) {
    await renderSugerencias();
    return;
  }
  const origen = urlOrigen(s.url);
  if (!origen) return;
  const mensaje = { tipo: 'agregar-tienda', id: s.productoId, url: s.url, anclajes: [] };
  if (!(await permisoOPestana(origen, mensaje))) {
    aviso(T('permiso_en_pestana'));
    return;
  }
  const respuesta = await enviar(mensaje);
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  await quitarSugerencia(s.url);
  await cargarDatos();
  renderLista();
  aviso(T('guardado_ok'));
}

async function ignorarSugerencia() {
  const { sugerencias = [] } = await chrome.storage.session.get('sugerencias');
  const s = sugerenciasVigentes(sugerencias)[0];
  if (s) await quitarSugerencia(s.url);
  await renderSugerencias();
}

// ---------- Detalle ----------

async function abrirDetalle(id) {
  const producto = estado.productos.find((p) => p.id === id);
  if (!producto) return;
  estado.detalleId = id;
  estado.rango = '30';
  estado.tiendaIdx = 0;
  estado.editando = false;
  estado.buscando = false;
  estado.confirmarEliminar = false;
  if (!producto.visto) {
    producto.visto = true;
    void enviar({ tipo: 'visto', id });
  }
  $('#vista-lista').hidden = true;
  const detalle = $('#vista-detalle');
  detalle.hidden = false;
  detalle.replaceChildren(el('p', { class: 'texto-suave', text: T('cargando') }));
  await refrescarDetalle();
}

function cerrarDetalle() {
  estado.detalleId = null;
  estado.metricas = null;
  estado.editando = false;
  estado.buscando = false;
  estado.confirmarEliminar = false;
  $('#vista-detalle').hidden = true;
  $('#vista-detalle').replaceChildren();
  $('#vista-lista').hidden = false;
  renderLista();
}

async function refrescarDetalle() {
  if (!estado.detalleId) return;
  const id = estado.detalleId;
  const respuesta = await enviar({ tipo: 'metricas', id });
  // Si se abrió otro producto mientras llegaba la respuesta, esta ya no aplica.
  if (estado.detalleId !== id) return;
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    cerrarDetalle();
    return;
  }
  estado.metricas = respuesta;
  renderDetalle();
}

function barraRango(minimo, maximo, actual, moneda) {
  if ([minimo, maximo, actual].some((valor) => valor === null || valor === undefined)) {
    return el('p', { class: 'texto-suave pequeno', text: T('rango_sin_datos') });
  }
  const posicion = maximo > minimo ? ((actual - minimo) / (maximo - minimo)) * 100 : 50;
  const flecha = el('span', { class: 'rango-flecha', attrs: { 'aria-hidden': 'true' } });
  flecha.style.left = `${Math.max(0, Math.min(100, posicion))}%`;
  return el('div', {}, [
    el('div', { class: 'rango' }, [el('span', { class: 'rango-pista' }), flecha]),
    el('div', { class: 'rango-etiquetas' }, [
      el('span', { text: `${T('rango_min')} ${dinero(minimo, moneda)}` }),
      el('span', { text: `${T('rango_max')} ${dinero(maximo, moneda)}` }),
    ]),
  ]);
}

function estadisticasDe(metricas, moneda) {
  if (!metricas) return el('p', { class: 'texto-suave pequeno', text: T('rango_sin_datos') });
  const filas = [
    [T('stats_minimo'), dinero(metricas.minimo, moneda)],
    [T('stats_maximo'), dinero(metricas.maximo, moneda)],
    [T('stats_ref30'), dinero(metricas.omnibus30d, moneda)],
    [T('stats_prom30'), dinero(metricas.promedio30d, moneda)],
    [T('stats_prom90'), dinero(metricas.promedio90d, moneda)],
    [T('stats_prom1a'), dinero(metricas.promedio1a, moneda)],
    [T('stats_todo'), dinero(metricas.promedioTodo, moneda)],
    [T('stats_costo'), dinero(metricas.costoTotal, moneda)],
  ];
  return el('div', { class: 'estadisticas' }, filas.map(([etiqueta, valor]) => el('div', { class: 'estadistica' }, [
    el('span', { text: etiqueta }),
    el('span', { text: valor }),
  ])));
}

// Gráfica en escalones (solo cambian los puntos de precio). Con una sola lectura no se dibuja: una línea plana engañaría.
function dibujarGrafica(serie, moneda, rango, contenedor) {
  const ahoraMs = Date.now();
  const dias = RANGOS.find((r) => r.clave === rango).dias;
  const inicio = dias ? ahoraMs - dias * MS_DIA : (serie.length ? serie[0][0] * MS_MINUTO : ahoraMs - MS_DIA);
  const puntos = [];
  const base = valorEn(serie, inicio);
  if (base !== undefined) puntos.push([inicio, base]);
  for (const [t, v] of serie) {
    const ms = t * MS_MINUTO;
    if (ms > inicio && ms <= ahoraMs) puntos.push([ms, v]);
  }
  const actual = valorEn(serie, ahoraMs);
  if (actual !== undefined) puntos.push([ahoraMs, actual]);
  const validos = puntos.filter(([, v]) => v > 0);
  const lecturasValidas = serie.filter(([, v]) => v > 0).length;
  if (lecturasValidas < 2 || validos.length < 2 || ahoraMs <= inicio) {
    return el('div', { class: 'grafica-vacia', text: T('grafica_vacia') });
  }

  const valores = validos.map(([, v]) => v);
  let minimo = Math.min(...valores);
  let maximo = Math.max(...valores);
  if (maximo === minimo) {
    minimo *= 0.98;
    maximo *= 1.02;
  }
  const W = 360;
  const H = 150;
  const PAD = 8;
  const x = (ms) => ((ms - inicio) / (ahoraMs - inicio)) * W;
  const y = (v) => PAD + (1 - (v - minimo) / (maximo - minimo)) * (H - PAD * 2);

  let trazo = '';
  validos.forEach(([ms, v], indice) => {
    const xi = x(ms).toFixed(1);
    const yi = y(v).toFixed(1);
    trazo += indice === 0 ? `M${xi} ${yi}` : ` H${xi} V${yi}`;
  });
  trazo += ` H${W}`;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafica', role: 'img', 'aria-label': T('grafica_titulo'), preserveAspectRatio: 'none' });
  svg.append(svgEl('path', { d: trazo, class: 'linea' }));
  for (const [ms, v] of validos) {
    svg.append(svgEl('circle', { cx: x(ms).toFixed(1), cy: y(v).toFixed(1), r: 2.5, class: 'punto' }));
  }
  const guia = svgEl('line', { x1: 0, x2: 0, y1: 0, y2: H, class: 'guia' });
  guia.style.display = 'none';
  svg.append(guia);

  const tip = el('div', { class: 'tip', hidden: true });
  contenedor.append(tip);
  svg.addEventListener('pointermove', (evento) => {
    const caja = svg.getBoundingClientRect();
    const cajaContenedor = contenedor.getBoundingClientRect();
    const relativo = (evento.clientX - caja.left) / caja.width;
    const ms = inicio + Math.max(0, Math.min(1, relativo)) * (ahoraMs - inicio);
    let elegido = validos[0];
    for (const punto of validos) if (punto[0] <= ms) elegido = punto;
    guia.setAttribute('x1', x(elegido[0]).toFixed(1));
    guia.setAttribute('x2', x(elegido[0]).toFixed(1));
    guia.style.display = '';
    tip.textContent = `${fecha(elegido[0])} · ${dinero(elegido[1], moneda)}`;
    tip.style.left = `${Math.max(0, Math.min(cajaContenedor.width - 130, evento.clientX - cajaContenedor.left - 60))}px`;
    tip.style.top = '4px';
    tip.hidden = false;
  });
  svg.addEventListener('pointerleave', () => {
    guia.style.display = 'none';
    tip.hidden = true;
  });
  return svg;
}

function bloqueGrafica(serie, moneda) {
  const segmentos = el('div', { class: 'segmentado', role: 'group' }, RANGOS.map((rango) => el('button', {
    type: 'button',
    'aria-pressed': estado.rango === rango.clave ? 'true' : 'false',
    text: T(rango.etiqueta),
    on: {
      click: () => {
        estado.rango = rango.clave;
        renderDetalle();
      },
    },
  })));
  const contenedor = el('div', { class: 'bloque-grafica' }, [
    el('div', { class: 'bloque-grafica-cab' }, [el('span', { class: 'texto-suave pequeno', text: T('grafica_titulo') }), segmentos]),
  ]);
  contenedor.append(dibujarGrafica(serie, moneda, estado.rango, contenedor));
  return contenedor;
}

function listaTiendas(producto) {
  const mejor = mejorDe(producto);
  return el('div', { class: 'tiendas-lista' }, producto.tiendas.map((tienda, indice) => {
    const claseEstado = tienda.estado === 'ok' ? 'estado-ok' : ESTADOS_ALERTA.includes(tienda.estado) ? 'estado-alerta' : '';
    const textoEstado = T(`est_${claveEstado(tienda.estado)}`) + (tienda.motivo ? ` · ${tienda.motivo}` : '');
    const esMasBarato = producto.tiendas.length > 1 && !!mejor && tienda.id === mejor.id;
    const unica = producto.tiendas.length <= 1;
    return el('div', {
      class: esMasBarato ? 'tienda mas-barato-fila' : 'tienda',
      'data-activa': indice === estado.tiendaIdx ? 'true' : 'false',
      on: {
        click: (evento) => {
          if (evento.target.closest('button')) return;
          estado.tiendaIdx = indice;
          renderDetalle();
        },
      },
    }, [
      el('span', { class: 'tienda-host' }, [
        tienda.host,
        esMasBarato ? el('span', { class: 'etiqueta-mas-barato', text: T('mas_barato_etiqueta') }) : null,
      ]),
      el('span', { class: 'tienda-precio', text: dinero(tienda.ultimo?.minor ?? null, producto.moneda) }),
      el('span', { class: `tienda-estado ${claseEstado}`, text: textoEstado, title: tienda.motivo || '' }),
      el('div', { class: 'tienda-acciones' }, [
        el('button', { type: 'button', class: 'boton pequeno', text: T('csv'), on: { click: () => exportarTiendaCsv(producto, tienda) } }),
        el('button', {
          type: 'button',
          class: 'boton pequeno peligro',
          text: T('quitar'),
          disabled: unica ? true : null,
          title: unica ? T('quitar_bloqueado') : '',
          on: { click: () => quitarTienda(producto, tienda) },
        }),
      ]),
    ]);
  }));
}

function formularioEdicion(producto) {
  const campo = (nombre, etiqueta, valor, extra = {}) => el('label', {}, [
    el('span', { text: etiqueta }),
    el('input', { name: nombre, value: valor ?? '', maxlength: 200, ...extra }),
  ]);
  const selector = (nombre, etiqueta, opciones, actual) => {
    const select = el('select', { name: nombre }, opciones.map(([valor, texto]) => el('option', { value: valor, text: texto })));
    select.value = String(actual);
    return el('label', {}, [el('span', { text: etiqueta }), select]);
  };
  const decimales = decimalesDe(producto.moneda);
  const formulario = el('form', { class: 'formulario', autocomplete: 'off' }, [
    campo('nombre', T('ed_nombre'), producto.nombre),
    el('div', { class: 'fila-dos' }, [
      campo('envio', T('ed_envio'), producto.envio ? aTexto(producto.envio, producto.moneda) : '', { inputmode: 'decimal' }),
      campo('impuestos', T('ed_impuestos'), producto.impuestos ? aTexto(producto.impuestos, producto.moneda) : '', { inputmode: 'decimal' }),
    ]),
    campo('objetivo', T('ed_objetivo'), producto.objetivo != null ? aTexto(producto.objetivo, producto.moneda) : '', {
      inputmode: 'decimal',
      placeholder: decimales ? '0.00' : '0',
    }),
    campo('etiquetas', T('ed_etiquetas'), producto.tags.join(', ')),
    el('div', { class: 'fila-dos' }, [
      campo('kw_oblig', T('ed_kw_oblig'), producto.kwOblig.join(', ')),
      campo('kw_excl', T('ed_kw_excl'), producto.kwExcl.join(', ')),
    ]),
    el('div', { class: 'fila-dos' }, [
      selector('intervalo', T('ed_intervalo'), [['', T('ed_global')], ...INTERVALOS.map((m) => [String(m), T(ETIQUETA_INTERVALO[m])])], producto.intervaloMin ?? ''),
      selector('rearme', T('ed_rearme'), [['global', T('rearme_global')], ...REARMES.map((m) => [String(m), T(ETIQUETA_REARME[m])])], producto.rearme === -1 ? 'global' : producto.rearme),
    ]),
    campo('umbral', T('ed_umbral'), producto.umbralCaida ?? '', {
      type: 'number',
      min: 1,
      max: 90,
      step: 1,
      placeholder: String(estado.ajustes.umbralCaida ?? 15),
    }),
    el('button', { type: 'submit', class: 'boton primario ancho', text: T('ed_guardar') }),
  ]);

  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const datos = new FormData(formulario);
    const envio = leerNumero(datos.get('envio'));
    const impuestos = leerNumero(datos.get('impuestos'));
    const objetivo = leerNumero(datos.get('objetivo'));
    if (Number.isNaN(envio) || Number.isNaN(impuestos) || Number.isNaN(objetivo)) {
      aviso(T('ed_numero_invalido'), 'error');
      return;
    }
    const intervalo = datos.get('intervalo');
    const umbral = datos.get('umbral');
    const rearme = datos.get('rearme');
    const respuesta = await enviar({
      tipo: 'editar',
      id: producto.id,
      cambios: {
        nombre: String(datos.get('nombre') ?? '').trim(),
        envio: envio ?? 0,
        impuestos: impuestos ?? 0,
        objetivo,
        tags: listas(datos.get('etiquetas')),
        keywords_obligatorias: listas(datos.get('kw_oblig')),
        keywords_excluidas: listas(datos.get('kw_excl')),
        intervaloMin: intervalo ? Number(intervalo) : null,
        umbralCaida: umbral ? Number(umbral) : null,
        rearme: rearme === 'global' ? -1 : Number(rearme),
      },
    });
    if (!respuesta.ok) {
      aviso(respuesta.motivo, 'error');
      return;
    }
    estado.editando = false;
    await cargarDatos();
    await refrescarDetalle();
    aviso(T('guardado_ok'));
  });
  return formulario;
}

// Búsqueda en otras tiendas: se abren pestañas que el usuario elige. La extensión no lee esas páginas.
function menuBusqueda(producto) {
  const consulta = producto.nombre || producto.tiendas[0].host;
  const casillas = BUSQUEDAS.map((sitio) => {
    const casilla = el('input', { type: 'checkbox', value: sitio.id });
    casilla.checked = true;
    return { sitio, casilla, etiqueta: el('label', { class: 'opcion-captura' }, [casilla, el('span', { text: sitio.nombre })]) };
  });
  const boton = el('button', {
    type: 'button',
    class: 'boton primario',
    text: T('buscar_abrir'),
    on: {
      click: () => {
        // La primera se abre activa para que se vea que algo pasó; el resto queda en segundo plano.
        let primera = true;
        for (const { sitio, casilla } of casillas) {
          if (!casilla.checked) continue;
          chrome.tabs.create({ url: sitio.url(consulta), active: primera });
          primera = false;
        }
      },
    },
  });
  return el('div', { class: 'bloque' }, [
    el('p', { class: 'texto-suave pequeno', text: T('buscar_nota') }),
    ...casillas.map((c) => c.etiqueta),
    boton,
  ]);
}

function renderDetalle() {
  const producto = estado.productos.find((p) => p.id === estado.detalleId);
  if (!producto) {
    cerrarDetalle();
    return;
  }
  const metricasTodas = estado.metricas?.tiendas ?? [];
  const mejor = mejorDe(producto);
  const metricasMejor = metricasTodas.find((t) => t.id === mejor?.id)?.metricas ?? null;
  const tiendaActiva = producto.tiendas[estado.tiendaIdx] ?? producto.tiendas[0];
  const moneda = producto.moneda;
  const variacion = variacionDe(mejor);
  const precioTexto = mejor ? dinero(mejor.ultimo.minor, moneda) : agotadoDe(producto) ? T('agotado') : T('sin_precio');
  const revisando = estado.revisando.has(producto.id);

  const cabecera = el('div', { class: 'detalle-cab' }, [
    el('button', { type: 'button', class: 'boton pequeno', text: `← ${T('volver')}`, on: { click: cerrarDetalle } }),
    el('h2', { text: producto.nombre || producto.tiendas[0].host }),
  ]);

  const equivalente = equivalenteDe(mejor, moneda);
  const bloquePrecio = el('div', { class: `precio-grande${revisando ? ' cargando' : ''}` }, [
    el('span', { class: 'precio', text: precioTexto }),
    equivalente ? el('span', { class: 'texto-suave pequeno', text: equivalente }) : null,
    variacion !== null && variacion !== 0 ? el('span', { class: `variacion ${variacion < 0 ? 'bajo' : 'subio'}`, text: porcentaje(variacion) }) : null,
    producto.objetivo != null ? el('span', { class: 'texto-suave pequeno', text: T('objetivo_de', { precio: dinero(producto.objetivo, moneda) }) }) : null,
    mejor && producto.tiendas.length > 1 ? el('p', { class: 'mas-barato', text: T('mas_barato', { host: mejor.host }) }) : null,
  ]);

  const acciones = el('div', { class: 'acciones' }, [
    el('button', {
      type: 'button',
      class: 'boton primario',
      text: T('revisar'),
      disabled: revisando ? true : null,
      on: { click: () => revisarAhora(producto.id) },
    }),
    el('button', { type: 'button', class: 'boton', text: T('leer_pestana'), on: { click: () => leerPestana(producto.id) } }),
    el('button', {
      type: 'button',
      class: 'boton',
      text: T('editar'),
      on: {
        click: () => {
          estado.editando = !estado.editando;
          renderDetalle();
        },
      },
    }),
    el('button', { type: 'button', class: 'boton', text: T('anadir_tienda'), on: { click: () => irACapturaVinculada(producto) } }),
    el('button', {
      type: 'button',
      class: 'boton',
      text: T('buscar_tiendas'),
      on: {
        click: () => {
          estado.buscando = !estado.buscando;
          renderDetalle();
        },
      },
    }),
    el('button', {
      type: 'button',
      class: 'boton peligro',
      text: estado.confirmarEliminar ? T('eliminar_confirmar') : T('eliminar'),
      on: { click: () => pedirEliminar(producto) },
    }),
  ]);

  const nodos = [
    cabecera,
    bloquePrecio,
    barraRango(metricasMejor?.minimo ?? null, metricasMejor?.maximo ?? null, mejor?.ultimo.minor ?? null, moneda),
    estadisticasDe(metricasMejor, moneda),
    bloqueGrafica(tiendaActiva.serie, moneda),
    el('p', { class: 'texto-suave pequeno', text: T('tiendas_titulo') }),
    listaTiendas(producto),
    acciones,
  ];
  if (estado.editando) nodos.push(formularioEdicion(producto));
  if (estado.buscando) nodos.push(menuBusqueda(producto));

  $('#vista-detalle').replaceChildren(...nodos);
}

// Lee la tienda de la pestaña que tienes abierta (tu propia sesión, sin peticiones de fondo).
async function leerPestana(id) {
  estado.revisando.add(id);
  renderDetalle();
  const respuesta = await enviar({ tipo: 'leer-pestana', id });
  estado.revisando.delete(id);
  if (!respuesta.ok) aviso(respuesta.motivo, 'error');
  else aviso(T('leer_pestana_ok'));
  await cargarDatos();
  await refrescarDetalle();
}

async function revisarAhora(id) {
  estado.revisando.add(id);
  renderDetalle();
  const respuesta = await enviar({ tipo: 'revisar', id });
  estado.revisando.delete(id);
  if (!respuesta.ok) aviso(respuesta.motivo, 'error');
  else aviso(T('revisado_ok'));
  await cargarDatos();
  await refrescarDetalle();
}

// Eliminar pide una segunda pulsación; la confirmación caduca a los 4 segundos.
function pedirEliminar(producto) {
  if (!estado.confirmarEliminar) {
    estado.confirmarEliminar = true;
    renderDetalle();
    setTimeout(() => {
      estado.confirmarEliminar = false;
      if (estado.detalleId === producto.id) renderDetalle();
    }, 4000);
    return;
  }
  void eliminarProducto(producto);
}

async function eliminarProducto(producto) {
  const respuesta = await enviar({ tipo: 'eliminar', id: producto.id });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  cerrarDetalle();
  await cargarDatos();
  renderLista();
  aviso(T('producto_eliminado'));
}

async function quitarTienda(producto, tienda) {
  const respuesta = await enviar({ tipo: 'eliminar-tienda', id: producto.id, tiendaId: tienda.id });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  await cargarDatos();
  if (respuesta.eliminado) {
    cerrarDetalle();
    aviso(T('producto_eliminado'));
    return;
  }
  estado.tiendaIdx = 0;
  await refrescarDetalle();
}

function exportarTiendaCsv(producto, tienda) {
  const nombre = `price-signal-${nombreArchivo(producto.nombre)}-${nombreArchivo(tienda.host)}.csv`;
  descargar(nombre, BOM_UTF8 + csvTienda(producto, tienda), 'text/csv;charset=utf-8');
  aviso(T('csv_ok'));
}

// ---------- Captura y alta ----------

async function cargarCapturas() {
  const todo = await chrome.storage.session.get(null);
  estado.capturas = Object.entries(todo)
    .filter(([clave]) => clave.startsWith('captura:'))
    .map(([clave, valor]) => ({ clave, ...valor }))
    .sort((a, b) => (b.t ?? 0) - (a.t ?? 0));
}

function llenarVincular(select, preseleccion = '') {
  select.replaceChildren(
    el('option', { value: '', text: T('cap_vincular_nuevo') }),
    ...estado.productos.map((p) => el('option', { value: p.id, text: T('cap_vincular_a', { nombre: p.nombre || p.tiendas[0].host }) })),
  );
  select.value = estado.productos.some((p) => p.id === preseleccion) ? preseleccion : '';
}

function renderCapturas() {
  llenarVincular($('#form-guardar').elements.vincular, estado.vincularA ?? '');
  llenarVincular($('#form-enlace').elements.vincular, estado.vincularA ?? '');
  const bloque = $('#bloque-pendiente');
  const captura = estado.capturas[0];
  bloque.hidden = !captura;
  if (!captura) return;
  $('#pendiente-host').textContent = T('pendiente_host', { host: anHost(captura.url) });
  const opciones = $('#pendiente-opciones');
  opciones.replaceChildren();
  if (captura.anclajes.length > 1) {
    opciones.append(el('p', { class: 'texto-suave pequeno', text: T('cap_elegir') }));
    captura.anclajes.forEach((ancla, indice) => {
      const texto = (ancla.etiqueta || T('precio_n', { n: indice + 1 })).slice(0, 70);
      opciones.append(el('label', { class: 'opcion-captura' }, [
        el('input', { type: 'radio', name: 'ancla', value: String(indice), ...(indice === 0 ? { checked: true } : {}) }),
        el('span', { text: texto }),
      ]));
    });
  }
}

function renderVincular() {
  let bloque = $('#bloque-vincular');
  if (!estado.vincularA) {
    if (bloque) bloque.remove();
    return;
  }
  const producto = estado.productos.find((p) => p.id === estado.vincularA);
  if (!producto) {
    estado.vincularA = null;
    if (bloque) bloque.remove();
    return;
  }
  if (!bloque) {
    bloque = el('div', { id: 'bloque-vincular', class: 'bloque' }, [
      el('p', { class: 'texto-suave', id: 'vincular-texto' }),
      el('button', {
        type: 'button',
        class: 'boton pequeno',
        text: T('cancelar'),
        on: {
          click: () => {
            estado.vincularA = null;
            renderVincular();
          },
        },
      }),
    ]);
    $('#panel-capturar').prepend(bloque);
  }
  $('#vincular-texto', bloque).textContent = T('cap_vincular_a', { nombre: producto.nombre || producto.tiendas[0].host });
}

function irACapturaVinculada(producto) {
  estado.vincularA = producto.id;
  cerrarDetalle();
  cambiarPestana('capturar');
}

// Lee los campos de un formulario. Devuelve null si algún importe no es válido.
function camposDesde(formulario) {
  const datos = new FormData(formulario);
  const objetivo = leerNumero(datos.get('objetivo'));
  const envio = leerNumero(datos.get('envio'));
  const impuestos = leerNumero(datos.get('impuestos'));
  if ([objetivo, envio, impuestos].some(Number.isNaN)) return null;
  return {
    nombre: String(datos.get('nombre') ?? '').trim(),
    objetivo,
    envio: envio ?? 0,
    impuestos: impuestos ?? 0,
    tags: listas(datos.get('tags')),
    keywords_obligatorias: listas(datos.get('kw_oblig')),
    keywords_excluidas: listas(datos.get('kw_excl')),
  };
}

function mostrarFusion(origen, coincidencia) {
  estado.fusion = { origen, destino: coincidencia.id };
  $('#fusion-texto').textContent = T('fusion_texto', { nombre: coincidencia.nombre });
  $('#bloque-fusion').hidden = false;
}

// Pide el permiso del sitio desde una pestaña de la extensión (permiso.html). Devuelve true si el permiso ya existe.
// Si no existe, guarda la acción pendiente, abre la pestaña de permiso y devuelve false.
async function permisoOPestana(origen, mensaje) {
  const existe = await chrome.permissions.contains({ origins: [`${origen}/*`] }).catch(() => false);
  if (existe) return true;
  await chrome.storage.session.set({ permisoPendiente: { origen, mensaje } });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`permiso.html?origen=${encodeURIComponent(origen)}`) });
  return false;
}

// Guarda un producto nuevo o una tienda extra.
// borrador: { nombre, formulario, valores }. Ya se borró al enviar; si no se guarda, vuelve al formulario.
async function guardarNuevo({ url, anclajes = [], campos, vincularA = null, clave = null, borrador = null }) {
  const origen = urlOrigen(url);
  if (!origen) {
    aviso(T('url_invalida'), 'error');
    await devolverBorrador(borrador);
    return;
  }
  // La clave de una captura es "captura:<pestaña>": el precio se lee en esa pestaña si sigue abierta.
  const tabId = clave ? Number(clave.split(':')[1]) : undefined;
  const mensaje = vincularA
    ? { tipo: 'agregar-tienda', id: vincularA, url, anclajes, tabId }
    : { tipo: 'agregar', datos: { url, anclajes, ...campos }, tabId };
  if (!(await permisoOPestana(origen, mensaje))) {
    aviso(T('permiso_en_pestana'));
    await devolverBorrador(borrador);
    return;
  }
  const respuesta = await enviar(mensaje);
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    await devolverBorrador(borrador);
    return;
  }
  if (clave) await chrome.storage.session.remove(clave);
  estado.vincularA = null;
  await cargarDatos();
  await cargarCapturas();
  renderLista();
  renderCapturas();
  renderVincular();
  if (respuesta.duplicado) aviso(T('ya_existe'));
  else aviso(T('guardado_ok'));
  if (respuesta.coincidencia) mostrarFusion(respuesta.id, respuesta.coincidencia);
  else cambiarPestana('watchlist');
}

// ---------- Borradores de los formularios ----------

// Lo escrito en los formularios se guarda en la sesión del navegador. Así no se pierde si la ventana se cierra
// (por ejemplo, al iniciar una captura en la página). Se borra cuando el producto se guarda.
const BORRADORES = { enlace: 'borrador:enlace', guardar: 'borrador:guardar' };
const camposBorrables = (formulario) => [...formulario.elements].filter((campo) =>
  campo.name && !['radio', 'submit', 'button'].includes(campo.type));

// Las escrituras y los borrados van en orden. Un "change" (al perder el foco al pulsar Guardar) puede escribir el
// borrador justo antes de que se borre; en ese orden, el borrador no debe volver a aparecer.
let colaBorradores = Promise.resolve();
function encolarBorrador(tarea) {
  colaBorradores = colaBorradores.then(tarea).catch(() => {});
  return colaBorradores;
}

function guardarBorrador(nombre, formulario) {
  const valores = Object.fromEntries(camposBorrables(formulario).map((campo) => [campo.name, campo.value]));
  return encolarBorrador(() => chrome.storage.session.set({ [BORRADORES[nombre]]: valores }));
}

async function restaurarBorrador(nombre, formulario) {
  const { [BORRADORES[nombre]]: valores } = await chrome.storage.session.get(BORRADORES[nombre]);
  if (!valores) return;
  for (const campo of camposBorrables(formulario)) {
    if (campo.name in valores) campo.value = String(valores[campo.name]);
  }
}

async function borrarBorrador(nombre, formulario) {
  await encolarBorrador(() => chrome.storage.session.remove(BORRADORES[nombre]));
  formulario.reset();
}

// Al enviar, el formulario se limpia y el borrador se borra de inmediato. Si el producto no se guarda (dirección
// inválida, permiso pendiente o error), los valores vuelven al formulario y al borrador.
async function devolverBorrador(borrador) {
  if (!borrador) return;
  for (const campo of camposBorrables(borrador.formulario)) {
    if (campo.name in borrador.valores) campo.value = String(borrador.valores[campo.name]);
  }
  await guardarBorrador(borrador.nombre, borrador.formulario);
}

const valoresDe = (formulario) => Object.fromEntries(camposBorrables(formulario).map((campo) => [campo.name, campo.value]));

// ---------- Tema, pestañas y textos ----------

function aplicarTema() {
  document.documentElement.dataset.tema = estado.tema;
}

async function fijarTema(tema) {
  estado.tema = tema;
  aplicarTema();
  await chrome.storage.local.set({ tema });
}

function moverIndicador() {
  const activa = $('.pestana[aria-selected="true"]');
  if (!activa) return;
  const indicador = $('#indicador');
  indicador.style.width = `${activa.offsetWidth}px`;
  indicador.style.transform = `translateX(${activa.offsetLeft}px)`;
}

function cambiarPestana(nombre) {
  for (const boton of $$('.pestana')) {
    boton.setAttribute('aria-selected', String(boton.dataset.pestana === nombre));
  }
  for (const panel of ['watchlist', 'metricas', 'capturar']) {
    $(`#panel-${panel}`).hidden = panel !== nombre;
  }
  moverIndicador();
  if (nombre === 'metricas') renderMetricas();
  if (nombre === 'capturar') {
    void cargarCapturas().then(() => {
      renderCapturas();
      renderVincular();
    });
  }
}

// Coloca los textos del idioma elegido en los elementos marcados con data-i18n*.
function aplicarTextos() {
  document.documentElement.lang = idioma().split('-')[0];
  document.title = T('marca');
  for (const nodo of $$('[data-i18n]')) nodo.textContent = T(nodo.dataset.i18n);
  for (const nodo of $$('[data-i18n-ph]')) nodo.placeholder = T(nodo.dataset.i18nPh);
  for (const nodo of $$('[data-i18n-aria]')) nodo.setAttribute('aria-label', T(nodo.dataset.i18nAria));
  $('#boton-tema').title = T('tema_cambiar');
  $('#idioma-rapido').title = T('idioma_label');
}

// ---------- Tasas y precio equivalente ----------

// Tasas de cambio para mostrar el precio equivalente. Se piden solo si hay una moneda destino elegida.
async function cargarTasas() {
  const destino = estado.ajustes.monedaDestino;
  if (!destino || destino === 'original') {
    estado.tasas = null;
    return;
  }
  const respuesta = await enviar({ tipo: 'tasas' });
  estado.tasas = respuesta.ok ? respuesta : null;
  if (estado.detalleId) void refrescarDetalle();
}

function equivalenteDe(tienda, moneda) {
  const destino = estado.ajustes.monedaDestino;
  if (!tienda?.ultimo || tienda.ultimo.minor <= 0 || !moneda || !destino || destino === 'original' || !estado.tasas) return null;
  const minor = convertirMinor({
    minor: tienda.ultimo.minor,
    origen: moneda,
    destino,
    valores: estado.tasas.valores,
    decimalesOrigen: decimalesDe(moneda),
    decimalesDestino: decimalesDe(destino),
  });
  return minor === null ? null : T('precio_equivalente', { precio: dinero(minor, destino) });
}

// ---------- Carga y eventos ----------

// Textos en el idioma que eligió la persona en ajustes. Si no se pueden leer, quedan las claves (no se rompe la ventana).
// Devuelve la preferencia guardada ("auto" o un idioma), para que el selector rápido muestre la elegida.
async function cargarIdioma() {
  const respuesta = await enviar({ tipo: 'idioma' });
  const preferencia = respuesta?.ok ? respuesta.preferencia : 'auto';
  const cargados = await cargarMensajes(preferencia).catch(() => null);
  if (cargados) {
    estadoTextos.idioma = cargados.idioma;
    estadoTextos.t = crearT(cargados.mensajes);
  }
  return preferencia;
}

async function cargarDatos() {
  const respuesta = await enviar({ tipo: 'listar' });
  if (!respuesta.ok) {
    aviso(respuesta.motivo ?? T('error_generico'), 'error');
    return false;
  }
  estado.productos = respuesta.productos;
  estado.ajustes = respuesta.ajustes;
  return true;
}

function conectarEventos() {
  for (const boton of $$('.pestana')) {
    boton.addEventListener('click', () => cambiarPestana(boton.dataset.pestana));
  }
  $('#boton-tema').addEventListener('click', () => fijarTema(estado.tema === 'oscuro' ? 'claro' : 'oscuro'));
  $('#boton-ajustes').addEventListener('click', () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL('interfaz/ajustes.html') });
  });
  // El idioma se aplica al cargar la ventana: al cambiarlo se guarda y la ventana se recarga.
  $('#idioma-rapido').addEventListener('change', async (evento) => {
    const respuesta = await enviar({ tipo: 'ajustes', cambios: { idioma: evento.target.value } });
    if (respuesta.ok) location.reload();
    else aviso(respuesta.motivo, 'error');
  });

  $('#buscar').addEventListener('input', (evento) => {
    estado.filtros.texto = evento.target.value;
    renderLista();
  });
  $('#filtro-tienda').addEventListener('change', (evento) => {
    estado.filtros.tienda = evento.target.value;
    renderLista();
  });
  $('#filtro-etiqueta').addEventListener('change', (evento) => {
    estado.filtros.etiqueta = evento.target.value;
    renderLista();
  });
  $('#orden').addEventListener('change', (evento) => {
    estado.orden = evento.target.value;
    renderLista();
  });
  // Un solo estado de cambio activo a la vez.
  for (const boton of $$('[data-estado]')) {
    boton.addEventListener('click', () => {
      estado.filtros.estado = boton.dataset.estado;
      for (const otro of $$('[data-estado]')) otro.setAttribute('aria-pressed', String(otro === boton));
      renderLista();
    });
  }
  $('#chip-oferta').addEventListener('click', (evento) => {
    estado.filtros.oferta = !estado.filtros.oferta;
    evento.currentTarget.setAttribute('aria-pressed', String(estado.filtros.oferta));
    renderLista();
  });
  $('#vacio-capturar').addEventListener('click', () => cambiarPestana('capturar'));

  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && estado.detalleId) cerrarDetalle();
  });

  $('#boton-capturar').addEventListener('click', async () => {
    const respuesta = await enviar({ tipo: 'iniciar-captura' });
    if (!respuesta.ok) {
      aviso(respuesta.motivo, 'error');
      return;
    }
    aviso(T('cap_captura_iniciada'));
    setTimeout(() => window.close(), 700);
  });

  $('#form-guardar').addEventListener('submit', (evento) => {
    evento.preventDefault();
    const captura = estado.capturas[0];
    if (!captura) return;
    const campos = camposDesde(evento.currentTarget);
    if (!campos) {
      aviso(T('ed_numero_invalido'), 'error');
      return;
    }
    const indice = Number(evento.currentTarget.querySelector('input[name="ancla"]:checked')?.value ?? 0);
    const anclaje = captura.anclajes[indice] ?? captura.anclajes[0];
    const vincular = evento.currentTarget.elements.vincular.value;
    const formulario = evento.currentTarget;
    const borrador = { nombre: 'guardar', formulario, valores: valoresDe(formulario) };
    const argumentos = {
      url: captura.url, anclajes: [anclaje], campos, vincularA: vincular || null, clave: captura.clave, borrador,
    };
    void borrarBorrador(borrador.nombre, formulario).then(() => guardarNuevo(argumentos));
  });

  $('#form-enlace').addEventListener('submit', (evento) => {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const campos = camposDesde(formulario);
    if (!campos) {
      aviso(T('ed_numero_invalido'), 'error');
      return;
    }
    // Si se elige un producto en "Vincular a", esta dirección es otra tienda de ese producto.
    const vincularA = formulario.elements.vincular.value || estado.vincularA || null;
    const borrador = { nombre: 'enlace', formulario, valores: valoresDe(formulario) };
    // Selector CSS opcional: se guarda como el anclaje de una captura, sin contexto de shadow DOM.
    const selectorCss = formulario.elements.selector.value.trim();
    if (selectorCss && !selectorCssValido(selectorCss)) {
      aviso(T('selector_invalido'), 'error');
      return;
    }
    const anclajes = selectorCss ? [{ selector: selectorCss, shadow: [], etiqueta: '', moneda: null }] : [];
    const argumentos = { url: formulario.elements.url.value.trim(), campos, vincularA, borrador, anclajes };
    void borrarBorrador(borrador.nombre, formulario).then(() => guardarNuevo(argumentos));
  });

  // Cada cambio se guarda como borrador: si la ventana se cierra, lo escrito sigue ahí al volver a abrirla.
  for (const [nombre, formulario] of [['enlace', $('#form-enlace')], ['guardar', $('#form-guardar')]]) {
    formulario.addEventListener('input', () => void guardarBorrador(nombre, formulario));
    formulario.addEventListener('change', () => void guardarBorrador(nombre, formulario));
  }

  $('#fusion-si').addEventListener('click', async () => {
    if (!estado.fusion) return;
    const respuesta = await enviar({ tipo: 'fusionar', origen: estado.fusion.origen, destino: estado.fusion.destino });
    if (!respuesta.ok) aviso(respuesta.motivo, 'error');
    else aviso(T('guardado_ok'));
    estado.fusion = null;
    $('#bloque-fusion').hidden = true;
    await cargarDatos();
    renderLista();
  });
  $('#fusion-no').addEventListener('click', () => {
    estado.fusion = null;
    $('#bloque-fusion').hidden = true;
  });

  $('#sugerencia-vincular').addEventListener('click', () => void vincularSugerencia());
  $('#sugerencia-ignorar').addEventListener('click', () => void ignorarSugerencia());

  // Si el tema cambia en la página de ajustes, esta ventana lo sigue.
  chrome.storage.onChanged.addListener((cambios, area) => {
    if (area !== 'local' || !cambios.tema) return;
    estado.tema = cambios.tema.newValue === 'oscuro' ? 'oscuro' : 'claro';
    aplicarTema();
  });
}

// ---------- Arranque ----------

async function iniciar() {
  if (await recargarSiCambio()) return;
  const preferenciaIdioma = await cargarIdioma();
  const preferencias = await chrome.storage.local.get({ tema: 'claro' });
  estado.tema = preferencias.tema === 'oscuro' ? 'oscuro' : 'claro';
  aplicarTema();
  aplicarTextos();
  conectarEventos();
  $('#idioma-rapido').value = preferenciaIdioma;
  await cargarDatos();
  renderLista();
  void cargarTasas();
  void enviar({ tipo: 'marcar-vistas' });
  await cargarCapturas();
  // Después de cargar las tiendas en "Vincular a", para que la opción guardada siga seleccionada.
  await restaurarBorrador('enlace', $('#form-enlace'));
  await restaurarBorrador('guardar', $('#form-guardar'));
  if (estado.capturas.length > 0) cambiarPestana('capturar');
  else moverIndicador();
}

void iniciar();
