// Price Signal · popup.js (Fase 2)
// Interfaz: watchlist, captura/alta y ajustes. Todo texto que viene de tiendas se muestra con textContent;
// no se usa innerHTML. Los cálculos de historial reutilizan metrics.js (globalThis.PPMetrics).
'use strict';

const MIN_MS = 60 * 1000;
const DIA_MS = 24 * 60 * MIN_MS;
const DECIMALES = { MXN: 2, USD: 2, EUR: 2, GBP: 2, JPY: 0, KRW: 0, CLP: 0 };
const RANGOS = [
  ['30', 30, 'rango_30'],
  ['90', 90, 'rango_90'],
  ['365', 365, 'rango_1a'],
  ['todo', null, 'rango_todo'],
];
const INTERVALOS = [60, 180, 360, 720, 1440, 4320, 7200];
const REARMES = [0, 60, 360, 1440];
const BUSQUEDAS = [
  { id: 'ml', nombre: 'Mercado Libre', url: (q) => `https://listado.mercadolibre.com.mx/${encodeURIComponent(q).replace(/%20/g, '-')}` },
  { id: 'amazon', nombre: 'Amazon MX', url: (q) => `https://www.amazon.com.mx/s?k=${encodeURIComponent(q)}` },
  { id: 'cyber', nombre: 'Cyberpuerta', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:cyberpuerta.mx ${q}`)}` },
  { id: 'ddtech', nombre: 'DDTech', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:ddtech.mx ${q}`)}` },
  { id: 'liverpool', nombre: 'Liverpool', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:liverpool.com.mx ${q}`)}` },
  { id: 'gshop', nombre: 'Google Shopping', url: (q) => `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(q)}` },
];
const ESTADOS_ALERTA = ['bloqueado', 'error', 'sin permiso', 'sin coincidencia', 'moneda distinta'];

const I18N = {
  es: {
    marca: 'Price Signal', idioma_label: 'Idioma', tema_label: 'Tema', tema_cambiar: 'Cambiar tema',
    tab_watchlist: 'Watchlist', tab_capturar: 'Capturar', tab_ajustes: 'Ajustes',
    kpi_vigilados: 'Vigilados', kpi_oferta: 'En oferta', kpi_minimo: 'Mínimo 30d',
    buscar_ph: 'Buscar por nombre, tienda o #etiqueta',
    filtro_todas_tiendas: 'Tiendas', filtro_todas_etiquetas: 'Etiquetas',
    orden_manual: 'Orden manual', orden_nombre: 'Nombre', orden_precio: 'Precio', orden_cambio: 'Cambio', orden_actualizado: 'Actualizado',
    estado_todos: 'Todos', estado_cambiados: 'Cambiados', estado_bajo: 'Ha bajado', estado_subio: 'Ha subido',
    chip_oferta: 'En oferta',
    vacio_titulo: 'Aún no vigilas ningún producto',
    vacio_texto: 'Elige el precio en una página o pega el enlace de un producto. Te avisamos cuando baje.',
    vacio_boton: 'Capturar el primer producto', sin_resultados: 'Ningún producto coincide con los filtros.',
    cap_titulo: 'Capturar con el cursor',
    cap_texto: 'Abre la página del producto, pulsa el botón y haz clic en el precio de contado. Puedes marcar varios y luego elegir cuál guardar. Esc termina.',
    cap_boton: 'Capturar precio en la página', cap_captura_iniciada: 'Haz clic en el precio en la página. Esc termina.',
    cap_pendiente_titulo: 'Precio capturado', pendiente_host: 'Elegido en {host}', cap_elegir: 'Hay varios precios. Elige cuál guardar:',
    precio_n: 'Precio {n}', cap_vincular_nuevo: 'Producto nuevo', cap_vincular_a: 'Como tienda de: {nombre}',
    cap_guardar: 'Guardar en la watchlist',
    enlace_titulo: 'Pegar un enlace', enlace_url: 'Dirección del producto (https)', enlace_guardar: 'Seguir este enlace',
    campo_nombre: 'Nombre', campo_objetivo: 'Precio objetivo', campo_envio: 'Envío', campo_impuestos: 'Impuestos no incluidos',
    campo_vincular: 'Vincular a', campo_etiquetas: 'Etiquetas (separadas por coma)',
    campo_kw_oblig: 'Palabras obligatorias', campo_kw_excl: 'Palabras excluidas',
    fusion_si: 'Fusionar', fusion_no: 'Dejar separados', fusion_texto: 'Parece el mismo producto que «{nombre}» (mismo código de producto). ¿Fusionarlos?',
    aj_prefs: 'Preferencias', aj_tema_oscuro: 'Oscuro', aj_tema_claro: 'Claro',
    aj_revision: 'Revisión y alertas', aj_frecuencia: 'Frecuencia de revisión', aj_rearme: 'Volver a avisar',
    int_1h: 'Cada 1 h', int_3h: 'Cada 3 h', int_6h: 'Cada 6 h', int_12h: 'Cada 12 h', int_24h: 'Cada 24 h', int_3d: 'Cada 3 días', int_5d: 'Cada 5 días',
    rearme_una: 'Una vez', rearme_1h: 'Cada 1 h', rearme_6h: 'Cada 6 h', rearme_24h: 'Cada 24 h', rearme_global: 'Usar la regla global',
    aj_umbral: 'Aviso por caída (%)',
    aj_escalar: 'Leer páginas con JavaScript en ventana minimizada (Sticky Window)',
    aj_sugerir: 'Sugerir productos que sigues al visitar otras tiendas',
    aj_leer_vistas: 'Leer el precio al abrir la página de una tienda que sigues',
    sugerencia_texto: 'Parece el mismo producto que sigues ({producto}). En {tienda} cuesta {precio}.',
    sugerencia_vincular: 'Vincular a este producto', sugerencia_ignorar: 'Ignorar',
    aj_guardar: 'Guardar reglas', aj_integra: 'Integraciones opcionales',
    aj_webhook: 'Webhook (https, recibe POST JSON)', guardar: 'Guardar',
    aj_sync: 'Sincronización (raw.githubusercontent.com)', aj_probar: 'Probar',
    aj_datos: 'Datos', aj_export_csv: 'Exportar CSV', aj_export_resp: 'Guardar respaldo', aj_import_resp: 'Cargar respaldo',
    aj_privacidad: 'Privacidad',
    aj_priv_1: 'Tus productos, historial y ajustes se guardan solo en este navegador.',
    aj_priv_2: 'Solo se leen las páginas de los enlaces que añades, y solo con permiso del sitio.',
    aj_priv_3: 'Se respeta robots.txt. Si una tienda muestra un captcha, el producto queda como bloqueado.',
    aj_priv_4: 'No hay cuentas ni analítica. El webhook y la sincronización se usan solo si los configuras.',
    rango_30: '30 días', rango_90: '90 días', rango_1a: '1 año', rango_todo: 'Todo',
    grafica_titulo: 'Historial', grafica_vacia: 'Aún no hay suficientes lecturas para dibujar la gráfica.',
    rango_min: 'Mín.', rango_max: 'Máx.', rango_sin_datos: 'Sin datos suficientes para el rango.',
    objetivo_de: 'Objetivo: {precio}', en_objetivo: 'En objetivo',
    stats_minimo: 'Mínimo histórico', stats_maximo: 'Máximo histórico', stats_ref30: 'Referencia 30 días',
    stats_prom30: 'Promedio 30 días', stats_prom90: 'Promedio 90 días', stats_prom1a: 'Promedio 1 año',
    stats_todo: 'Promedio total', stats_costo: 'Costo total',
    tiendas_titulo: 'Tiendas',
    agotado: 'Agotado', sin_precio: 'Sin precio',
    est_ok: 'Vigente', est_sin_verificar: 'Sin verificar', est_por_verificar: 'Por verificar',
    est_bloqueado: 'Bloqueado', est_sin_precio: 'Sin precio', est_sin_permiso: 'Sin permiso',
    est_sin_coincidencia: 'No coincide', est_moneda_distinta: 'Otra moneda', est_error: 'Error', est_pendiente: 'Pendiente',
    volver: 'Volver', editar: 'Editar', revisar: 'Revisar ahora', eliminar: 'Eliminar', eliminar_confirmar: 'Confirmar',
    leer_pestana: 'Leer pestaña abierta', leer_pestana_ok: 'Precio leído de la pestaña abierta.',
    anadir_tienda: 'Añadir tienda', buscar_tiendas: 'Buscar en otras tiendas', cancelar: 'Cancelar', quitar: 'Quitar',
    buscar_nota: 'Se abren en pestañas nuevas. Price Signal no lee estas páginas; tú decides cuáles abrir.',
    buscar_abrir: 'Abrir seleccionadas',
    quitar_bloqueado: 'Para quitar la única tienda, elimina el producto.',
    ed_nombre: 'Nombre', ed_envio: 'Envío', ed_impuestos: 'Impuestos no incluidos', ed_objetivo: 'Precio objetivo',
    ed_etiquetas: 'Etiquetas', ed_kw_oblig: 'Palabras obligatorias', ed_kw_excl: 'Palabras excluidas',
    ed_intervalo: 'Frecuencia', ed_umbral: 'Aviso por caída (%)', ed_rearme: 'Volver a avisar', ed_guardar: 'Guardar cambios',
    ed_global: 'Global', ed_numero_invalido: 'Revisa los importes: usa solo números.',
    csv: 'CSV', csv_ok: 'CSV descargado.',
    mas_barato: 'Más barato en {host}', mas_barato_etiqueta: 'Más barato',
    cargando: 'Cargando…', revisado_ok: 'Revisión terminada.', producto_eliminado: 'Producto eliminado.',
    guardado_ok: 'Guardado en tu watchlist.', ya_existe: 'Ese enlace ya estaba en tu watchlist.',
    captura_pendiente_guardada: 'Precio guardado.', url_invalida: 'La dirección debe empezar con https://',
    sin_permiso_aviso: 'Sin permiso del sitio no se puede leer el precio. Acepta el permiso para continuar.',
    permiso_en_pestana: 'Se abrió una pestaña para conceder el permiso del sitio. Acéptalo allí y vuelve aquí.',
    sin_respuesta: 'La extensión no respondió. Intenta de nuevo.', error_generico: 'Ocurrió un error.',
    filtro_limpio: '', reglas_ok: 'Reglas guardadas.', webhook_ok: 'Webhook guardado.',
    sync_ok: 'Archivo leído: {n} producto(s).', sync_error: 'No se pudo leer ese archivo.',
    respaldo_ok: 'Respaldo guardado ({n} producto(s)).', respaldo_error: 'El archivo no es un respaldo válido.',
    respaldo_grande: 'El archivo es demasiado grande.',
    importado_ok: 'Importados: {n}. Omitidos: {o}.', tiendas_limite: 'Un producto admite hasta 5 tiendas.',
    version_texto: 'Price Signal {v}',
  },
  en: {
    marca: 'Price Signal', idioma_label: 'Language', tema_label: 'Theme', tema_cambiar: 'Switch theme',
    tab_watchlist: 'Watchlist', tab_capturar: 'Capture', tab_ajustes: 'Settings',
    kpi_vigilados: 'Tracked', kpi_oferta: 'On sale', kpi_minimo: '30-day low',
    buscar_ph: 'Search by name, store or #tag',
    filtro_todas_tiendas: 'Stores', filtro_todas_etiquetas: 'Tags',
    orden_manual: 'Manual order', orden_nombre: 'Name', orden_precio: 'Price', orden_cambio: 'Change', orden_actualizado: 'Updated',
    estado_todos: 'All', estado_cambiados: 'Changed', estado_bajo: 'Dropped', estado_subio: 'Rose',
    chip_oferta: 'On sale',
    vacio_titulo: "You're not tracking anything yet",
    vacio_texto: 'Pick the price on a page or paste a product link. We will tell you when it drops.',
    vacio_boton: 'Capture your first product', sin_resultados: 'No product matches these filters.',
    cap_titulo: 'Capture with the cursor',
    cap_texto: 'Open the product page, press the button and click the regular price. You can mark several and pick one. Esc finishes.',
    cap_boton: 'Capture price on the page', cap_captura_iniciada: 'Click the price on the page. Esc finishes.',
    cap_pendiente_titulo: 'Captured price', pendiente_host: 'Picked on {host}', cap_elegir: 'There are several prices. Pick which one to save:',
    precio_n: 'Price {n}', cap_vincular_nuevo: 'New product', cap_vincular_a: 'As a store of: {nombre}',
    cap_guardar: 'Save to watchlist',
    enlace_titulo: 'Paste a link', enlace_url: 'Product address (https)', enlace_guardar: 'Track this link',
    campo_nombre: 'Name', campo_objetivo: 'Target price', campo_envio: 'Shipping', campo_impuestos: 'Taxes not included',
    campo_vincular: 'Link to', campo_etiquetas: 'Tags (comma separated)',
    campo_kw_oblig: 'Required words', campo_kw_excl: 'Excluded words',
    fusion_si: 'Merge', fusion_no: 'Keep separate', fusion_texto: 'This looks like the same product as “{nombre}” (same product code). Merge them?',
    aj_prefs: 'Preferences', aj_tema_oscuro: 'Dark', aj_tema_claro: 'Light',
    aj_revision: 'Checks and alerts', aj_frecuencia: 'Check frequency', aj_rearme: 'Alert again',
    int_1h: 'Every 1 h', int_3h: 'Every 3 h', int_6h: 'Every 6 h', int_12h: 'Every 12 h', int_24h: 'Every 24 h', int_3d: 'Every 3 days', int_5d: 'Every 5 days',
    rearme_una: 'Once', rearme_1h: 'Every 1 h', rearme_6h: 'Every 6 h', rearme_24h: 'Every 24 h', rearme_global: 'Use global rule',
    aj_umbral: 'Drop alert (%)',
    aj_escalar: 'Read JavaScript pages in a minimized window (Sticky Window)',
    aj_sugerir: 'Suggest products you track when you visit other stores',
    aj_leer_vistas: 'Read the price when you open a store page you track',
    sugerencia_texto: 'This looks like the same product you track ({producto}). At {tienda} it costs {precio}.',
    sugerencia_vincular: 'Link to this product', sugerencia_ignorar: 'Ignore',
    aj_guardar: 'Save rules', aj_integra: 'Optional integrations',
    aj_webhook: 'Webhook (https, receives JSON POST)', guardar: 'Save',
    aj_sync: 'Sync (raw.githubusercontent.com)', aj_probar: 'Test',
    aj_datos: 'Data', aj_export_csv: 'Export CSV', aj_export_resp: 'Save backup', aj_import_resp: 'Load backup',
    aj_privacidad: 'Privacy',
    aj_priv_1: 'Your products, history and settings stay only in this browser.',
    aj_priv_2: 'Only the pages of the links you add are read, and only with the site permission.',
    aj_priv_3: 'robots.txt is respected. If a store shows a captcha, the product is marked as blocked.',
    aj_priv_4: 'No accounts and no analytics. Webhook and sync are used only if you set them up.',
    rango_30: '30 days', rango_90: '90 days', rango_1a: '1 year', rango_todo: 'All',
    grafica_titulo: 'History', grafica_vacia: 'Not enough readings yet to draw the chart.',
    rango_min: 'Min', rango_max: 'Max', rango_sin_datos: 'Not enough data for this range.',
    objetivo_de: 'Target: {precio}', en_objetivo: 'At target',
    stats_minimo: 'All-time low', stats_maximo: 'All-time high', stats_ref30: '30-day reference',
    stats_prom30: 'Average 30 days', stats_prom90: 'Average 90 days', stats_prom1a: 'Average 1 year',
    stats_todo: 'Overall average', stats_costo: 'Total cost',
    tiendas_titulo: 'Stores',
    agotado: 'Out of stock', sin_precio: 'No price',
    est_ok: 'Current', est_sin_verificar: 'Not verified', est_por_verificar: 'To verify',
    est_bloqueado: 'Blocked', est_sin_precio: 'No price', est_sin_permiso: 'No permission',
    est_sin_coincidencia: 'No match', est_moneda_distinta: 'Other currency', est_error: 'Error', est_pendiente: 'Pending',
    volver: 'Back', editar: 'Edit', revisar: 'Check now', eliminar: 'Delete', eliminar_confirmar: 'Confirm',
    leer_pestana: 'Read open tab', leer_pestana_ok: 'Price read from the open tab.',
    anadir_tienda: 'Add store', buscar_tiendas: 'Search other stores', cancelar: 'Cancel', quitar: 'Remove',
    buscar_nota: 'They open in new tabs. Price Signal does not read these pages; you choose which to open.',
    buscar_abrir: 'Open selected',
    quitar_bloqueado: 'To remove the only store, delete the product.',
    ed_nombre: 'Name', ed_envio: 'Shipping', ed_impuestos: 'Taxes not included', ed_objetivo: 'Target price',
    ed_etiquetas: 'Tags', ed_kw_oblig: 'Required words', ed_kw_excl: 'Excluded words',
    ed_intervalo: 'Frequency', ed_umbral: 'Drop alert (%)', ed_rearme: 'Alert again', ed_guardar: 'Save changes',
    ed_global: 'Global', ed_numero_invalido: 'Check the amounts: use numbers only.',
    csv: 'CSV', csv_ok: 'CSV downloaded.',
    mas_barato: 'Cheapest at {host}', mas_barato_etiqueta: 'Cheapest',
    cargando: 'Loading…', revisado_ok: 'Check finished.', producto_eliminado: 'Product deleted.',
    guardado_ok: 'Saved to your watchlist.', ya_existe: 'That link was already in your watchlist.',
    captura_pendiente_guardada: 'Price saved.', url_invalida: 'The address must start with https://',
    sin_permiso_aviso: 'Without site permission the price cannot be read. Accept the permission to continue.',
    permiso_en_pestana: 'A tab opened to grant site access. Accept it there and come back here.',
    sin_respuesta: 'The extension did not respond. Try again.', error_generico: 'Something went wrong.',
    filtro_limpio: '', reglas_ok: 'Rules saved.', webhook_ok: 'Webhook saved.',
    sync_ok: 'File read: {n} product(s).', sync_error: 'That file could not be read.',
    respaldo_ok: 'Backup saved ({n} product(s)).', respaldo_error: 'The file is not a valid backup.',
    respaldo_grande: 'The file is too large.',
    importado_ok: 'Imported: {n}. Skipped: {o}.', tiendas_limite: 'A product supports up to 5 stores.',
    version_texto: 'Price Signal {v}',
  },
};

// ---------- Estado ----------

const estado = {
  idioma: 'es',
  tema: 'oscuro',
  productos: [],
  ajustes: {},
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

function T(clave, vars = {}) {
  const diccionario = I18N[estado.idioma] || I18N.es;
  let texto = diccionario[clave] ?? I18N.es[clave] ?? clave;
  for (const [nombre, valor] of Object.entries(vars)) texto = texto.replace(`{${nombre}}`, String(valor));
  return texto;
}

const locale = () => (estado.idioma === 'en' ? 'en-US' : 'es-MX');

// Crea nodos HTML sin innerHTML. props: class, text, on (eventos), attrs, y cualquier atributo.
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

function svgEl(tag, attrs = {}) {
  const nodo = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [clave, valor] of Object.entries(attrs)) nodo.setAttribute(clave, String(valor));
  return nodo;
}

const normal = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const hoy = () => new Date().toISOString().slice(0, 10);
const claveEstado = (estadoTexto) => String(estadoTexto).replace(/ /g, '_');
const decimalesDe = (moneda) => DECIMALES[moneda || 'MXN'] ?? 2;
const aMayor = (minor, moneda) => (minor / 10 ** decimalesDe(moneda)).toFixed(decimalesDe(moneda));
const comparar = (a, b) => (a === b ? 0 : a < b ? -1 : 1);

function dinero(minor, moneda) {
  if (minor === -1) return T('agotado');
  if (minor === null || minor === undefined) return '—';
  const decimales = decimalesDe(moneda);
  return new Intl.NumberFormat(locale(), {
    style: 'currency',
    currency: moneda || 'MXN',
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(minor / 10 ** decimales);
}

function porcentaje(valor) {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(valor) + '%';
}

function fecha(ms) {
  return new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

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

// "1,299.50", "1.299,50" o "4699": devuelve número, null si está vacío o NaN si no es un número.
function leerNumero(texto) {
  let s = String(texto ?? '').trim().replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const numero = Number(s);
  return Number.isFinite(numero) && numero >= 0 ? numero : Number.NaN;
}

const listas = (texto) => String(texto ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function csvCampo(texto) {
  return `"${String(texto ?? '').replace(/"/g, '""')}"`;
}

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

function nombreArchivo(producto) {
  return (producto.nombre || 'producto').replace(/[^\w-]+/g, '-').slice(0, 40);
}

let temporizadorAviso = null;
function aviso(texto, tipo = 'ok') {
  const nodo = $('#aviso');
  nodo.textContent = texto;
  nodo.dataset.tipo = tipo;
  nodo.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => { nodo.hidden = true; }, 3200);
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

function variacionDe(tienda) {
  if (!tienda) return null;
  const valores = tienda.serie.map(([, v]) => v).filter((v) => v > 0);
  if (valores.length < 2) return null;
  const anterior = valores[valores.length - 2];
  const actual = valores[valores.length - 1];
  return ((actual - anterior) / anterior) * 100;
}

function minimoEnVentana(serie, dias) {
  const inicio = Date.now() - dias * DIA_MS;
  const base = PPMetrics.valorEn(serie, inicio);
  const valores = serie.filter(([t]) => t * MIN_MS >= inicio).map(([, v]) => v);
  if (base !== undefined) valores.push(base);
  const validos = valores.filter((v) => v > 0);
  return validos.length ? Math.min(...validos) : null;
}

function enMinimo30(producto) {
  const mejor = mejorDe(producto);
  // Con una sola lectura no hay un mínimo que comparar.
  if (!mejor || mejor.serie.filter(([, v]) => v > 0).length < 2) return false;
  return minimoEnVentana(mejor.serie, 30) === mejor.ultimo.minor;
}

// ---------- Watchlist ----------

function renderKpis() {
  $('#kpi-vigilados').textContent = String(estado.productos.length);
  $('#kpi-oferta').textContent = String(estado.productos.filter(enOferta).length);
  $('#kpi-minimo').textContent = String(estado.productos.filter(enMinimo30).length);
}

function llenarSelect(select, valores, actual, textoTodas, prefijo = '') {
  select.replaceChildren(
    el('option', { value: '', text: textoTodas }),
    ...valores.map((valor) => el('option', { value: valor, text: prefijo + valor })),
  );
  select.value = valores.includes(actual) ? actual : '';
}

function renderSelectoresFiltro() {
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
    nombre: (a, b) => (a.nombre || '').localeCompare(b.nombre || '', locale()),
    precio: (a, b) => comparar(precioDe(a), precioDe(b)),
    cambio: (a, b) => comparar(variacionDe(mejorDe(a)) ?? 0, variacionDe(mejorDe(b)) ?? 0),
    actualizado: (a, b) => (b.actualizado ?? 0) - (a.actualizado ?? 0),
  };
  return lista.sort(orden[estado.orden] ?? orden.manual);
}

function tarjeta(p) {
  const mejor = mejorDe(p);
  const variacion = variacionDe(mejor);
  const clases = ['tarjeta'];
  if (p.cambio && !p.visto) clases.push(p.cambio.tipo === 'bajo' ? 'resalte-bajo' : 'resalte-subio');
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
    el('div', { class: 'tarjeta-cab' }, [
      miniatura,
      el('div', { class: 'tarjeta-titulo' }, [
        el('h3', { text: titulo }),
        el('p', { class: 'host', text: [...new Set(p.tiendas.map((t) => t.host))].join(' · ') }),
      ]),
    ]),
    el('div', { class: 'tarjeta-pie' }, [
      el('span', { class: 'precio', text: precioTexto }),
      variacion !== null && variacion !== 0
        ? el('span', { class: `pill ${variacion < 0 ? 'bajo' : 'subio'}`, text: porcentaje(variacion) })
        : null,
      enOferta(p) ? el('span', { class: 'pill objetivo', text: T('en_objetivo') }) : null,
    ]),
    p.tags.length ? el('div', { class: 'etiquetas' }, p.tags.map((tag) => el('span', { class: 'etiqueta', text: '#' + tag }))) : null,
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
  renderKpis();
  renderSelectoresFiltro();
  const hayProductos = estado.productos.length > 0;
  $('#kpis').hidden = !hayProductos;
  $('#barra-busqueda').hidden = !hayProductos;
  $('#vacio').hidden = hayProductos;
  const lista = visibles();
  $('#sin-resultados').hidden = !hayProductos || lista.length > 0;
  $('#lista').replaceChildren(...lista.map(tarjeta));
}

function mostrarVistaPrevia(url, ancla) {
  if (!url) return;
  const vista = $('#vista-previa');
  const imagen = $('img', vista);
  imagen.onerror = () => { vista.hidden = true; };
  imagen.src = url;
  const caja = ancla.getBoundingClientRect();
  vista.style.left = `${Math.max(8, Math.min(window.innerWidth - 136, caja.right - 130))}px`;
  vista.style.top = `${Math.max(8, Math.min(window.innerHeight - 136, caja.top - 40))}px`;
  vista.hidden = false;
}

function ocultarVistaPrevia() {
  $('#vista-previa').hidden = true;
}

// Arrastrar para reordenar (solo con orden manual).
const listaNodo = $('#lista');

function tarjetaBajo(y) {
  const candidatas = [...listaNodo.querySelectorAll('.tarjeta:not(.arrastrando)')];
  return candidatas.find((nodo) => {
    const caja = nodo.getBoundingClientRect();
    return y < caja.top + caja.height / 2;
  }) ?? null;
}

async function guardarOrdenVisible() {
  const idsVisibles = [...listaNodo.querySelectorAll('.tarjeta')].map((nodo) => nodo.dataset.id);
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
  const nodo = evento.target.closest('.tarjeta');
  if (!nodo || estado.orden !== 'manual') return;
  estado.arrastrando = nodo;
  nodo.classList.add('arrastrando');
  evento.dataTransfer.effectAllowed = 'move';
  evento.dataTransfer.setData('text/plain', nodo.dataset.id);
});

listaNodo.addEventListener('dragover', (evento) => {
  if (!estado.arrastrando) return;
  evento.preventDefault();
  const despues = tarjetaBajo(evento.clientY);
  if (despues) listaNodo.insertBefore(estado.arrastrando, despues);
  else listaNodo.appendChild(estado.arrastrando);
});

listaNodo.addEventListener('drop', (evento) => {
  if (!estado.arrastrando) return;
  evento.preventDefault();
  guardarOrdenVisible();
});

listaNodo.addEventListener('dragend', () => {
  if (estado.arrastrando) estado.arrastrando.classList.remove('arrastrando');
  estado.arrastrando = null;
});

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
  // Si el usuario abrió otro producto mientras esperábamos, esta respuesta ya no aplica.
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
  if (minimo === null || minimo === undefined || maximo === null || maximo === undefined || actual === null || actual === undefined) {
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

function dibujarGrafica(serie, moneda, rango, contenedor) {
  const ahoraMs = Date.now();
  const dias = RANGOS.find(([clave]) => clave === rango)[1];
  const inicio = dias ? ahoraMs - dias * DIA_MS : (serie.length ? serie[0][0] * MIN_MS : ahoraMs - DIA_MS);
  const puntos = [];
  const base = PPMetrics.valorEn(serie, inicio);
  if (base !== undefined) puntos.push([inicio, base]);
  for (const [t, v] of serie) {
    const ms = t * MIN_MS;
    if (ms > inicio && ms <= ahoraMs) puntos.push([ms, v]);
  }
  const actual = PPMetrics.valorEn(serie, ahoraMs);
  if (actual !== undefined) puntos.push([ahoraMs, actual]);
  const validos = puntos.filter(([, v]) => v > 0);
  // Con una sola lectura no hay historial que dibujar: una línea plana engañaría.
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
  const segmentos = el('div', { class: 'segmentado', role: 'group' }, RANGOS.map(([clave, , etiqueta]) => el('button', {
    type: 'button',
    'aria-pressed': estado.rango === clave ? 'true' : 'false',
    text: T(etiqueta),
    on: {
      click: () => {
        estado.rango = clave;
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
          disabled: producto.tiendas.length <= 1 ? true : null,
          title: producto.tiendas.length <= 1 ? T('quitar_bloqueado') : '',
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
  const formulario = el('form', { class: 'formulario tarjeta-bloque', autocomplete: 'off' }, [
    campo('nombre', T('ed_nombre'), producto.nombre),
    el('div', { class: 'fila-dos' }, [
      campo('envio', T('ed_envio'), producto.envio ? aMayor(producto.envio, producto.moneda) : '', { inputmode: 'decimal' }),
      campo('impuestos', T('ed_impuestos'), producto.impuestos ? aMayor(producto.impuestos, producto.moneda) : '', { inputmode: 'decimal' }),
    ]),
    campo('objetivo', T('ed_objetivo'), producto.objetivo != null ? aMayor(producto.objetivo, producto.moneda) : '', { inputmode: 'decimal', placeholder: decimales ? '0.00' : '0' }),
    campo('etiquetas', T('ed_etiquetas'), producto.tags.join(', ')),
    el('div', { class: 'fila-dos' }, [
      campo('kw_oblig', T('ed_kw_oblig'), producto.kwOblig.join(', ')),
      campo('kw_excl', T('ed_kw_excl'), producto.kwExcl.join(', ')),
    ]),
    el('div', { class: 'fila-dos' }, [
      selector('intervalo', T('ed_intervalo'), [['', T('ed_global')], ...INTERVALOS.map((m) => [String(m), T(`int_${m === 60 ? '1h' : m === 180 ? '3h' : m === 360 ? '6h' : m === 720 ? '12h' : m === 1440 ? '24h' : m === 4320 ? '3d' : '5d'}`)])], producto.intervaloMin ?? ''),
      selector('rearme', T('ed_rearme'), [['global', T('rearme_global')], ...REARMES.map((m) => [String(m), T(m === 0 ? 'rearme_una' : m === 60 ? 'rearme_1h' : m === 360 ? 'rearme_6h' : 'rearme_24h')])], producto.rearme === -1 ? 'global' : producto.rearme),
    ]),
    campo('umbral', T('ed_umbral'), producto.umbralCaida ?? '', { type: 'number', min: 1, max: 90, step: 1, placeholder: String(estado.ajustes.umbralCaida ?? 15) }),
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
        // La primera búsqueda se abre activa para que se vea que algo pasó; el resto en segundo plano.
        let primera = true;
        for (const { sitio, casilla } of casillas) {
          if (!casilla.checked) continue;
          chrome.tabs.create({ url: sitio.url(consulta), active: primera });
          primera = false;
        }
      },
    },
  });
  return el('div', { class: 'tarjeta-bloque' }, [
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
  const cargandoPrecio = estado.revisando.has(producto.id) ? ' cargando' : '';

  const cabecera = el('div', { class: 'detalle-cab' }, [
    el('button', { type: 'button', class: 'boton pequeno', text: `← ${T('volver')}`, on: { click: cerrarDetalle } }),
    el('h2', { text: producto.nombre || producto.tiendas[0].host }),
  ]);

  const bloquePrecio = el('div', { class: `precio-grande${cargandoPrecio}` }, [
    el('span', { class: 'precio', text: precioTexto }),
    variacion !== null && variacion !== 0 ? el('span', { class: `pill ${variacion < 0 ? 'bajo' : 'subio'}`, text: porcentaje(variacion) }) : null,
    producto.objetivo != null ? el('span', { class: 'texto-suave pequeno', text: T('objetivo_de', { precio: dinero(producto.objetivo, moneda) }) }) : null,
    mejor && producto.tiendas.length > 1 ? el('p', { class: 'mas-barato', text: T('mas_barato', { host: mejor.host }) }) : null,
  ]);

  const acciones = el('div', { class: 'acciones' }, [
    el('button', {
      type: 'button',
      class: 'boton primario',
      text: T('revisar'),
      disabled: estado.revisando.has(producto.id) ? true : null,
      on: { click: () => revisarAhora(producto.id) },
    }),
    el('button', { type: 'button', class: 'boton', text: T('leer_pestana'), on: { click: () => leerPestana(producto.id) } }),
    el('button', { type: 'button', class: 'boton', text: T('editar'), on: { click: () => { estado.editando = !estado.editando; renderDetalle(); } } }),
    el('button', { type: 'button', class: 'boton', text: T('anadir_tienda'), on: { click: () => irACapturaVinculada(producto) } }),
    el('button', { type: 'button', class: 'boton', text: T('buscar_tiendas'), on: { click: () => { estado.buscando = !estado.buscando; renderDetalle(); } } }),
    el('button', { type: 'button', class: 'boton peligro', text: estado.confirmarEliminar ? T('eliminar_confirmar') : T('eliminar'), on: { click: () => pedirEliminar(producto) } }),
  ]);

  const nodos = [
    cabecera,
    bloquePrecio,
    barraRango(
      metricasMejor?.minimo ?? null,
      metricasMejor?.maximo ?? null,
      mejor?.ultimo.minor ?? null,
      moneda,
    ),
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
  const decimales = decimalesDe(producto.moneda);
  const lineas = ['fecha,precio'];
  for (const [t, v] of tienda.serie) {
    const precio = v === -1 ? 'sin stock' : (v / 10 ** decimales).toFixed(decimales);
    lineas.push(`${new Date(t * MIN_MS).toISOString()},${precio}`);
  }
  descargar(`price-signal-${nombreArchivo(producto)}-${tienda.host}.csv`, '\uFEFF' + lineas.join('\n'), 'text/csv;charset=utf-8');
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
  // Los selectores de "Vincular a" no dependen de que haya una captura pendiente.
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
    bloque = el('div', { id: 'bloque-vincular', class: 'tarjeta-bloque' }, [
      el('p', { class: 'texto-suave', id: 'vincular-texto' }),
      el('button', { type: 'button', class: 'boton pequeno', text: T('cancelar'), on: { click: () => { estado.vincularA = null; renderVincular(); } } }),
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

// Guarda un producto nuevo o una tienda extra. Pide el permiso del sitio dentro del propio gesto del usuario.
// ---------- Sugerencias al navegar ----------

// Sugerencias de páginas que parecen un producto que ya sigues y que todavía no están en la lista.
function sugerenciasVigentes(sugerencias) {
  return sugerencias.filter((s) =>
    estado.productos.some((p) => p.id === s.productoId) &&
    !estado.productos.some((p) => p.tiendas.some((t) => t.url === s.url)));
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

// Pide el permiso de un sitio desde una pestaña de la extensión (ver permiso.js).
// Devuelve true si el permiso ya existe. Si no, guarda la acción pendiente, abre la pestaña y devuelve false.
async function permisoOPestana(origen, mensaje) {
  const existe = await chrome.permissions.contains({ origins: [`${origen}/*`] }).catch(() => false);
  if (existe) return true;
  await chrome.storage.session.set({ permisoPendiente: { origen, mensaje } });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`permiso.html?origen=${encodeURIComponent(origen)}`) });
  return false;
}

async function guardarNuevo({ url, anclajes = [], campos, vincularA = null, clave = null }) {
  const origen = urlOrigen(url);
  if (!origen) {
    aviso(T('url_invalida'), 'error');
    return;
  }
  const mensaje = vincularA
    ? { tipo: 'agregar-tienda', id: vincularA, url, anclajes }
    : { tipo: 'agregar', datos: { url, anclajes, ...campos } };
  if (!(await permisoOPestana(origen, mensaje))) {
    aviso(T('permiso_en_pestana'));
    return;
  }
  const respuesta = await enviar(mensaje);
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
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
  if (respuesta.coincidencia) {
    mostrarFusion(respuesta.id, respuesta.coincidencia);
  } else {
    cambiarPestana('watchlist');
  }
}

// ---------- Ajustes ----------

function aplicarTema() {
  document.documentElement.dataset.tema = estado.tema;
  for (const boton of $$('[data-tema-opcion]')) {
    boton.setAttribute('aria-pressed', String(boton.dataset.temaOpcion === estado.tema));
  }
}

async function fijarTema(tema) {
  estado.tema = tema;
  aplicarTema();
  await chrome.storage.sync.set({ tema });
}

async function fijarIdioma(idioma) {
  estado.idioma = idioma;
  await chrome.storage.sync.set({ idioma });
  aplicarIdioma();
}

function renderAjustes() {
  const ajustes = estado.ajustes;
  $('#aj-intervalo').value = String(ajustes.intervaloMin ?? 360);
  $('#aj-rearme').value = String(ajustes.rearme ?? 0);
  $('#aj-umbral').value = String(ajustes.umbralCaida ?? 15);
  $('#aj-escalar').checked = ajustes.escalarJs !== false;
  $('#aj-sugerir').checked = ajustes.sugerir !== false;
  $('#aj-leer-vistas').checked = ajustes.leerPaginasVistas !== false;
  $('#aj-webhook').value = ajustes.webhook || '';
  $('#aj-sync').value = ajustes.sincronizacion || '';
  $('#aj-idioma').value = estado.idioma;
  $('#version').textContent = T('version_texto', { v: chrome.runtime.getManifest().version });
  aplicarTema();
}

function mostrarEstadoSync(texto, tipo = 'ok') {
  const nodo = $('#aj-sync-estado');
  nodo.textContent = texto;
  nodo.hidden = false;
  nodo.style.color = tipo === 'error' ? 'var(--aviso-error)' : '';
}

function exportarCsvTodo() {
  const lineas = ['producto,tienda,fecha,precio'];
  for (const producto of estado.productos) {
    const decimales = decimalesDe(producto.moneda);
    for (const tienda of producto.tiendas) {
      for (const [t, v] of tienda.serie) {
        const precio = v === -1 ? 'sin stock' : (v / 10 ** decimales).toFixed(decimales);
        lineas.push([csvCampo(producto.nombre), csvCampo(tienda.host), new Date(t * MIN_MS).toISOString(), precio].join(','));
      }
    }
  }
  descargar(`price-signal-historial-${hoy()}.csv`, '\uFEFF' + lineas.join('\n'), 'text/csv;charset=utf-8');
  aviso(T('csv_ok'));
}

function exportarRespaldo() {
  const datos = {
    formato: 'price-signal-respaldo',
    version: 3,
    creado: new Date().toISOString(),
    productos: estado.productos.map((p) => ({
      nombre: p.nombre,
      imagen: p.imagen,
      moneda: p.moneda,
      objetivo: p.objetivo,
      envio: p.envio,
      impuestos: p.impuestos,
      tags: p.tags,
      kwOblig: p.kwOblig,
      kwExcl: p.kwExcl,
      identificador: p.identificador,
      tiendas: p.tiendas.map((t) => ({ url: t.url, anclajes: t.anclajes })),
    })),
  };
  descargar(`price-signal-respaldo-${hoy()}.json`, JSON.stringify(datos, null, 2), 'application/json');
  aviso(T('respaldo_ok', { n: estado.productos.length }));
}

async function importarRespaldo(archivo) {
  if (archivo.size > 2_000_000) {
    aviso(T('respaldo_grande'), 'error');
    return;
  }
  try {
    const datos = JSON.parse(await archivo.text());
    if (datos?.formato !== 'price-signal-respaldo' || !Array.isArray(datos.productos)) throw new Error('formato');
    const respuesta = await enviar({ tipo: 'importar', productos: datos.productos });
    if (!respuesta.ok) throw new Error(respuesta.motivo);
    await cargarDatos();
    renderLista();
    aviso(T('importado_ok', { n: respuesta.importados, o: respuesta.omitidos }));
  } catch {
    aviso(T('respaldo_error'), 'error');
  }
}

// ---------- Carga y pestañas ----------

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

function moverIndicador() {
  const activa = $('.pestana[aria-selected="true"]');
  if (!activa) return;
  const indicador = $('#indicador');
  indicador.style.width = `${activa.offsetWidth}px`;
  indicador.style.transform = `translateX(${activa.offsetLeft - 3}px)`;
}

function cambiarPestana(nombre) {
  for (const boton of $$('.pestana')) {
    boton.setAttribute('aria-selected', String(boton.dataset.pestana === nombre));
  }
  for (const panel of ['watchlist', 'capturar', 'ajustes']) {
    $(`#panel-${panel}`).hidden = panel !== nombre;
  }
  moverIndicador();
  if (nombre === 'capturar') {
    void cargarCapturas().then(() => {
      renderCapturas();
      renderVincular();
    });
  }
  if (nombre === 'ajustes') renderAjustes();
}

function aplicarIdioma() {
  document.documentElement.lang = estado.idioma;
  document.documentElement.dir = ['ar', 'he', 'fa', 'ur'].includes(estado.idioma) ? 'rtl' : 'ltr';
  for (const nodo of $$('[data-i18n]')) nodo.textContent = T(nodo.dataset.i18n);
  for (const nodo of $$('[data-i18n-ph]')) nodo.placeholder = T(nodo.dataset.i18nPh);
  for (const nodo of $$('[data-i18n-aria]')) nodo.setAttribute('aria-label', T(nodo.dataset.i18nAria));
  $('#selector-idioma').value = estado.idioma;
  $('#aj-idioma').value = estado.idioma;
  $('#boton-tema').title = T('tema_cambiar');
  renderLista();
  if (estado.detalleId) renderDetalle();
  if (!$('#panel-ajustes').hidden) renderAjustes();
  moverIndicador();
}

// ---------- Eventos ----------

function conectarEventos() {
  for (const boton of $$('.pestana')) {
    boton.addEventListener('click', () => cambiarPestana(boton.dataset.pestana));
  }
  $('#selector-idioma').addEventListener('change', (e) => fijarIdioma(e.target.value));
  $('#aj-idioma').addEventListener('change', (e) => fijarIdioma(e.target.value));
  $('#boton-tema').addEventListener('click', () => fijarTema(estado.tema === 'oscuro' ? 'claro' : 'oscuro'));
  for (const boton of $$('[data-tema-opcion]')) {
    boton.addEventListener('click', () => fijarTema(boton.dataset.temaOpcion));
  }

  $('#buscar').addEventListener('input', (e) => {
    estado.filtros.texto = e.target.value;
    renderLista();
  });
  $('#filtro-tienda').addEventListener('change', (e) => {
    estado.filtros.tienda = e.target.value;
    renderLista();
  });
  $('#filtro-etiqueta').addEventListener('change', (e) => {
    estado.filtros.etiqueta = e.target.value;
    renderLista();
  });
  $('#orden').addEventListener('change', (e) => {
    estado.orden = e.target.value;
    renderLista();
  });
  // Estado del último cambio: una sola opción activa a la vez.
  for (const boton of document.querySelectorAll('[data-estado]')) {
    boton.addEventListener('click', () => {
      estado.filtros.estado = boton.dataset.estado;
      for (const otro of document.querySelectorAll('[data-estado]')) otro.setAttribute('aria-pressed', String(otro === boton));
      renderLista();
    });
  }
  $('#chip-oferta').addEventListener('click', (e) => {
    estado.filtros.oferta = !estado.filtros.oferta;
    e.currentTarget.setAttribute('aria-pressed', String(estado.filtros.oferta));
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
    void guardarNuevo({ url: captura.url, anclajes: [anclaje], campos, vincularA: vincular || null, clave: captura.clave });
  });

  $('#form-enlace').addEventListener('submit', (evento) => {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    const campos = camposDesde(formulario);
    if (!campos) {
      aviso(T('ed_numero_invalido'), 'error');
      return;
    }
    // Si eliges un producto en "Vincular a", esta dirección es otra tienda de ese producto.
    const vincularA = formulario.elements.vincular.value || estado.vincularA || null;
    void guardarNuevo({ url: formulario.elements.url.value.trim(), campos, vincularA });
  });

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
  $('#aj-guardar').addEventListener('click', async () => {
    const respuesta = await enviar({
      tipo: 'ajustes',
      cambios: {
        intervaloMin: Number($('#aj-intervalo').value),
        rearme: Number($('#aj-rearme').value),
        umbralCaida: Number($('#aj-umbral').value),
        escalarJs: $('#aj-escalar').checked,
        sugerir: $('#aj-sugerir').checked,
        leerPaginasVistas: $('#aj-leer-vistas').checked,
      },
    });
    if (!respuesta.ok) {
      aviso(respuesta.motivo, 'error');
      return;
    }
    estado.ajustes = respuesta.ajustes;
    aviso(T('reglas_ok'));
  });

  $('#aj-guardar-webhook').addEventListener('click', async () => {
    const url = $('#aj-webhook').value.trim();
    if (url) {
      const origen = urlOrigen(url);
      if (!origen) {
        aviso(T('url_invalida'), 'error');
        return;
      }
      if (!(await permisoOPestana(origen, { tipo: 'ajustes', cambios: { webhook: url } }))) {
        aviso(T('permiso_en_pestana'));
        return;
      }
    }
    const respuesta = await enviar({ tipo: 'ajustes', cambios: { webhook: url } });
    if (!respuesta.ok) aviso(respuesta.motivo, 'error');
    else {
      estado.ajustes = respuesta.ajustes;
      aviso(T('webhook_ok'));
    }
  });

  $('#aj-probar-sync').addEventListener('click', async () => {
    const url = $('#aj-sync').value.trim();
    const origen = urlOrigen(url);
    if (!origen) {
      mostrarEstadoSync(T('url_invalida'), 'error');
      return;
    }
    if (!(await permisoOPestana(origen, null))) {
      mostrarEstadoSync(T('permiso_en_pestana'));
      return;
    }
    try {
      const respuesta = await fetch(url, { credentials: 'omit', cache: 'no-store' });
      if (!respuesta.ok) throw new Error(String(respuesta.status));
      const datos = await respuesta.json();
      const n = Array.isArray(datos) ? datos.length : Array.isArray(datos?.productos) ? datos.productos.length : 0;
      mostrarEstadoSync(T('sync_ok', { n }));
      await enviar({ tipo: 'ajustes', cambios: { sincronizacion: url } });
    } catch {
      mostrarEstadoSync(T('sync_error'), 'error');
    }
  });

  $('#aj-exportar-csv').addEventListener('click', exportarCsvTodo);
  $('#aj-exportar-respaldo').addEventListener('click', exportarRespaldo);
  $('#aj-importar-btn').addEventListener('click', () => $('#aj-importar').click());
  $('#aj-importar').addEventListener('change', (e) => {
    const archivo = e.target.files[0];
    e.target.value = '';
    if (archivo) void importarRespaldo(archivo);
  });
}

// ---------- Arranque ----------

async function iniciar() {
  const preferencias = await chrome.storage.sync.get({
    tema: 'oscuro',
    idioma: String(navigator.language || 'es').toLowerCase().startsWith('en') ? 'en' : 'es',
  });
  estado.tema = preferencias.tema === 'claro' ? 'claro' : 'oscuro';
  estado.idioma = preferencias.idioma === 'en' ? 'en' : 'es';
  aplicarTema();
  aplicarIdioma();
  conectarEventos();
  await cargarDatos();
  renderLista();
  void enviar({ tipo: 'marcar-vistas' });
  await cargarCapturas();
  if (estado.capturas.length > 0) cambiarPestana('capturar');
  else moverIndicador();
}

iniciar();
