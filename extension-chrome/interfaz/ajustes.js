// Price Signal · interfaz/ajustes.js
// Página de ajustes: preferencias, revisión y alertas, avisos fuera del navegador, datos y privacidad.
// Es un módulo ES. Valida aquí lo que se puede validar antes de enviar, con las mismas reglas que usa el service
// worker (background/alertas.js), y guarda a través de mensajes. Las copias de seguridad y el CSV se generan con
// datos/exportar.js, el mismo código que probamos en Node.
// Textos: el idioma elegido en esta misma página (interfaz/textos.js). Ningún dato de tiendas se escribe con innerHTML.

import { CANALES, sanearCanales, validarConfiguracion } from '../background/alertas.js';
import { BOM_UTF8, MAX_BYTES_RESPALDO, crearRespaldo, csvHistorial, fechaParaArchivo, validarRespaldo } from '../datos/exportar.js';
import { MONEDAS_DESTINO } from '../extraccion/moneda-cambio.js';
import { cargarMensajes, crearT } from './textos.js';

const $ = (selector, raiz = document) => raiz.querySelector(selector);
const $$ = (selector, raiz = document) => [...raiz.querySelectorAll(selector)];

// Estado de textos: se llena al arrancar (cargarIdioma). Hasta entonces T devuelve la clave.
const estadoTextos = { t: null, idioma: 'es' };

// Texto en el idioma elegido, con sustitución de {nombre}. Si falta la clave, se muestra la clave.
function T(clave, variables = {}) {
  return estadoTextos.t ? estadoTextos.t(clave, variables) : clave;
}

// Nombres de canal para los textos de aviso. Las marcas no se traducen.
const NOMBRE_CANAL = {
  navegador: () => T('canal_navegador'),
  ntfy: () => 'ntfy',
  telegram: () => 'Telegram',
  appsScript: () => 'Google Apps Script',
  resend: () => 'Resend',
};

const nombreCanal = (canal) => NOMBRE_CANAL[canal]?.() ?? canal;

const MAX_UMBRAL = 90;
const MIN_UMBRAL = 1;

let temporizadorAviso = null;
function aviso(texto, tipo = 'ok') {
  const nodo = $('#aviso');
  nodo.textContent = texto;
  nodo.dataset.tipo = tipo;
  nodo.hidden = false;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => {
    nodo.hidden = true;
  }, 3600);
}

async function enviar(mensaje) {
  try {
    const respuesta = await chrome.runtime.sendMessage(mensaje);
    return respuesta ?? { ok: false, motivo: T('sin_respuesta') };
  } catch (error) {
    return { ok: false, motivo: String(error?.message ?? error) };
  }
}

function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  setTimeout(() => {
    enlace.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

// ---------- Textos y tema ----------

// Textos en el idioma que eligió la persona en ajustes. Si no se pueden leer, quedan las claves.
async function cargarIdioma() {
  const respuesta = await enviar({ tipo: 'idioma' });
  const preferencia = respuesta?.ok ? respuesta.preferencia : 'auto';
  const cargados = await cargarMensajes(preferencia).catch(() => null);
  if (!cargados) return preferencia;
  estadoTextos.idioma = cargados.idioma;
  estadoTextos.t = crearT(cargados.mensajes);
  return preferencia;
}

function aplicarTextos() {
  document.documentElement.lang = estadoTextos.idioma;
  document.title = `${T('tab_ajustes')} · ${T('marca')}`;
  for (const nodo of $$('[data-i18n]')) nodo.textContent = T(nodo.dataset.i18n);
  for (const nodo of $$('[data-i18n-ph]')) nodo.placeholder = T(nodo.dataset.i18nPh);
  for (const nodo of $$('[data-i18n-aria]')) nodo.setAttribute('aria-label', T(nodo.dataset.i18nAria));
}

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  for (const boton of $$('[data-tema-opcion]')) {
    boton.setAttribute('aria-pressed', String(boton.dataset.temaOpcion === tema));
  }
}

async function fijarTema(tema) {
  aplicarTema(tema);
  await chrome.storage.local.set({ tema });
}

// ---------- Reglas generales ----------

// Llena la lista de monedas de "Mostrar también en" (la primera opción es no mostrar equivalentes).
function llenarMonedas() {
  const selector = $('#aj-moneda');
  selector.replaceChildren(
    new Option(T('aj_moneda_original'), 'original'),
    ...MONEDAS_DESTINO.map((moneda) => new Option(moneda, moneda)),
  );
}

function pintarReglas(ajustes) {
  $('#aj-intervalo').value = String(ajustes.intervaloMin ?? 360);
  $('#aj-rearme').value = String(ajustes.rearme ?? 0);
  $('#aj-umbral').value = String(ajustes.umbralCaida ?? 15);
  $('#aj-escalar').checked = ajustes.escalarJs !== false;
  $('#aj-sugerir').checked = ajustes.sugerir !== false;
  $('#aj-leer-vistas').checked = ajustes.leerPaginasVistas !== false;
  $('#aj-aviso-cambio').checked = ajustes.avisoCualquierCambio === true;
  $('#aj-moneda').value = ajustes.monedaDestino || 'original';
}

async function guardarReglas() {
  const umbral = Number($('#aj-umbral').value);
  if (!Number.isInteger(umbral) || umbral < MIN_UMBRAL || umbral > MAX_UMBRAL) {
    aviso(T('aj_umbral_rango'), 'error');
    return;
  }
  const respuesta = await enviar({
    tipo: 'ajustes',
    cambios: {
      intervaloMin: Number($('#aj-intervalo').value),
      rearme: Number($('#aj-rearme').value),
      umbralCaida: umbral,
      escalarJs: $('#aj-escalar').checked,
      sugerir: $('#aj-sugerir').checked,
      leerPaginasVistas: $('#aj-leer-vistas').checked,
      avisoCualquierCambio: $('#aj-aviso-cambio').checked,
      monedaDestino: $('#aj-moneda').value,
    },
  });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  aviso(T('reglas_ok'));
}

// ---------- Avisos fuera del navegador ----------

// Lee el formulario de canales tal como está en pantalla (guardado o no) y lo deja con la forma del service worker.
function leerCanales() {
  const crudos = {};
  for (const bloque of $$('.canal[data-canal]')) {
    const config = {};
    for (const campo of $$('[data-campo]', bloque)) {
      config[campo.dataset.campo] = campo.type === 'checkbox' ? campo.checked : campo.value.trim();
    }
    crudos[bloque.dataset.canal] = config;
  }
  return sanearCanales(crudos);
}

function pintarCanales(canales) {
  for (const bloque of $$('.canal[data-canal]')) {
    const config = canales[bloque.dataset.canal] ?? {};
    for (const campo of $$('[data-campo]', bloque)) {
      const valor = config[campo.dataset.campo];
      if (campo.type === 'checkbox') campo.checked = valor === true;
      else campo.value = typeof valor === 'string' ? valor : '';
    }
  }
}

async function guardarCanales() {
  const canales = leerCanales();
  // Un canal activo con datos incompletos no se guarda: se indica cuál y qué falta.
  for (const canal of CANALES) {
    const config = canales[canal];
    if (!config.activo) continue;
    const motivo = validarConfiguracion(canal, config);
    if (motivo) {
      aviso(T('canal_invalido', { canal: nombreCanal(canal), motivo }), 'error');
      return;
    }
  }
  const respuesta = await enviar({ tipo: 'canales-guardar', canales });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  aviso(T('canal_guardado'));
}

// Envía un aviso de prueba por un canal con los datos que hay en pantalla (sin necesidad de guardar antes).
async function probarCanal(canal, boton) {
  boton.disabled = true;
  const respuesta = await enviar({ tipo: 'canales-probar', canal, canales: leerCanales() });
  boton.disabled = false;
  if (respuesta.ok) {
    aviso(T('canal_prueba_ok', { canal: nombreCanal(canal) }));
    return;
  }
  aviso(T('canal_error', { canal: nombreCanal(canal), motivo: respuesta.motivo ?? T('error_generico') }), 'error');
}

// ---------- Datos ----------

async function exportarCsvTodo() {
  const respuesta = await enviar({ tipo: 'listar' });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  descargar(`price-signal-historial-${fechaParaArchivo()}.csv`, BOM_UTF8 + csvHistorial(respuesta.productos), 'text/csv;charset=utf-8');
  aviso(T('csv_ok'));
}

async function exportarRespaldo() {
  const respuesta = await enviar({ tipo: 'listar' });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  const respaldo = crearRespaldo(respuesta.productos, new Date());
  descargar(`price-signal-respaldo-${fechaParaArchivo()}.json`, JSON.stringify(respaldo, null, 2), 'application/json');
  aviso(T('respaldo_ok', { n: respuesta.productos.length }));
}

async function importarRespaldo(archivo) {
  if (archivo.size > MAX_BYTES_RESPALDO) {
    aviso(T('respaldo_grande'), 'error');
    return;
  }
  const lectura = validarRespaldo(await archivo.text());
  if (!lectura.ok) {
    aviso(T('respaldo_error'), 'error');
    return;
  }
  const respuesta = await enviar({ tipo: 'importar', productos: lectura.productos });
  if (!respuesta.ok) {
    aviso(respuesta.motivo, 'error');
    return;
  }
  aviso(T('importado_ok', { n: respuesta.importados, o: respuesta.omitidos }));
}

// ---------- Eventos y arranque ----------

function conectarEventos() {
  for (const boton of $$('[data-tema-opcion]')) {
    boton.addEventListener('click', () => void fijarTema(boton.dataset.temaOpcion));
  }
  $('#aj-guardar').addEventListener('click', () => void guardarReglas());
  $('#canales-guardar').addEventListener('click', () => void guardarCanales());
  for (const boton of $$('[data-probar]')) {
    boton.addEventListener('click', () => void probarCanal(boton.dataset.probar, boton));
  }
  $('#aj-exportar-csv').addEventListener('click', () => void exportarCsvTodo());
  $('#aj-exportar-respaldo').addEventListener('click', () => void exportarRespaldo());
  $('#aj-importar-btn').addEventListener('click', () => $('#aj-importar').click());
  $('#aj-importar').addEventListener('change', (evento) => {
    const archivo = evento.target.files[0];
    evento.target.value = '';
    if (archivo) void importarRespaldo(archivo);
  });

  // Si el tema cambia en el popup, esta página lo sigue.
  chrome.storage.onChanged.addListener((cambios, area) => {
    if (area !== 'local' || !cambios.tema) return;
    aplicarTema(cambios.tema.newValue === 'oscuro' ? 'oscuro' : 'claro');
  });
}

// Estado de la IA: solo se muestra si está activa y si hay clave guardada. La clave nunca vuelve a la página.
function pintarIa(configuracion) {
  $('#ia-activa').checked = configuracion.activa === true;
  $('#ia-estado').textContent = configuracion.tieneClave ? T('ia_con_clave') : T('ia_sin_clave');
}

async function cambiarIa(cambios, textoOk) {
  const respuesta = await enviar({ tipo: 'ia-guardar', cambios });
  if (!respuesta.ok) {
    aviso(T('ia_formato'), 'error');
    return false;
  }
  pintarIa(respuesta);
  if (textoOk) aviso(textoOk);
  return true;
}

function conectarIa() {
  $('#ia-activa').addEventListener('change', (evento) => {
    void cambiarIa({ activa: evento.target.checked });
  });
  $('#ia-guardar').addEventListener('click', async () => {
    const campo = $('#ia-clave');
    const clave = campo.value.trim();
    if (!clave) {
      aviso(T('ia_formato'), 'error');
      return;
    }
    if (await cambiarIa({ clave }, T('ia_guardado'))) campo.value = '';
  });
  $('#ia-borrar').addEventListener('click', async () => {
    $('#ia-clave').value = '';
    await cambiarIa({ clave: '' }, T('ia_borrado'));
  });
}

async function iniciar() {
  const preferenciaIdioma = await cargarIdioma();
  const { tema } = await chrome.storage.local.get({ tema: 'claro' });
  aplicarTema(tema === 'oscuro' ? 'oscuro' : 'claro');
  aplicarTextos();
  llenarMonedas();
  conectarEventos();
  $('#aj-idioma').value = preferenciaIdioma;
  // El idioma se aplica al cargar la página, así que al cambiarlo se guarda y la página se recarga.
  $('#aj-idioma').addEventListener('change', async (evento) => {
    const respuesta = await enviar({ tipo: 'ajustes', cambios: { idioma: evento.target.value } });
    if (respuesta.ok) location.reload();
    else aviso(respuesta.motivo, 'error');
  });
  $('#version').textContent = T('version_texto', { v: chrome.runtime.getManifest().version });

  const ajustes = await enviar({ tipo: 'ajustes', cambios: {} });
  if (ajustes.ok) pintarReglas(ajustes.ajustes);
  else aviso(ajustes.motivo, 'error');

  const canales = await enviar({ tipo: 'canales' });
  if (canales.ok) pintarCanales(canales.canales);
  else aviso(canales.motivo, 'error');

  conectarIa();
  const ia = await enviar({ tipo: 'ia' });
  if (ia.ok) pintarIa(ia);
  else aviso(ia.motivo, 'error');
}

void iniciar();
