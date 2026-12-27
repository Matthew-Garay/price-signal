// Pruebas unitarias del parser de precios y del módulo de métricas de la extensión v3.
// Ejecutar desde la carpeta del proyecto:  node --test tests/test_parser_metrics.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extension = new URL('../extension-chrome/', import.meta.url);
await import(pathToFileURL(fileURLToPath(new URL('parser.js', extension))).href);
await import(pathToFileURL(fileURLToPath(new URL('metrics.js', extension))).href);
const P = globalThis.PPParser;
const M = globalThis.PPMetrics;

const monto = (texto, moneda) => P.parsearMonto(texto, moneda);
const minor = (texto, moneda) => monto(texto, moneda)?.minor ?? null;

const DIA = 86400000;
const AHORA = Date.UTC(2026, 11, 23);
const t = (dias) => AHORA + dias * DIA;
const minuto = (dias) => Math.floor(t(dias) / 60000);

test('parser: formatos de precio por moneda', () => {
  assert.equal(minor('$4,699.00', 'MXN'), 469900);
  assert.deepEqual([minor('1.299,50 €'), monto('1.299,50 €').moneda], [129950, 'EUR']);
  assert.deepEqual([minor('¥12,800'), monto('¥12,800').decimales], [12800, 0]);
  assert.equal(minor('1 299 MXN'), 129900);
  assert.equal(minor('4 699,50', 'MXN'), 469950);
  assert.equal(minor('1,299.50', 'MXN'), 129950);
  assert.deepEqual([minor('MX$4,699'), monto('MX$4,699').moneda], [469900, 'MXN']);
  assert.equal(minor('12,99', 'MXN'), 1299);
  assert.equal(minor('1\u00a0299,50', 'MXN'), 129950);
  assert.equal(minor(4699, 'MXN'), 469900);
});

// Casos heredados de la extensión anterior (alertas-precios): miles con puntos y texto elegido a mano.
test('parser: precio dentro de un texto elegido a mano', () => {
  assert.equal(minor('1.000.000', 'MXN'), 100000000);
  assert.equal(minor('Precio: $1,299.00 MXN'), 129900);
  assert.equal(minor('\n  $ 849\n  IVA incluido 16%', 'MXN'), 84900);
  assert.equal(monto('gratis'), null);
});

test('parser: cuotas, ahorros y textos sin precio no se leen como precio', () => {
  assert.equal(monto('12x $399'), null);
  assert.equal(monto('Ahorras $500'), null);
  assert.equal(monto('Envío gratis'), null);
});

test('parser: disponibilidad de schema.org', () => {
  assert.equal(P.disponibilidadDe('https://schema.org/OutOfStock'), false);
  assert.equal(P.disponibilidadDe('https://schema.org/InStock'), true);
});

test('métricas: la serie solo guarda cambios de precio', () => {
  let serie = [];
  serie = M.agregarLectura(serie, t(-10), 100000);
  serie = M.agregarLectura(serie, t(-9), 100000);
  serie = M.agregarLectura(serie, t(-5), 50000);
  assert.equal(serie.length, 2);
});

test('métricas: el omnibus de 30 días excluye la lectura actual', () => {
  let serie = [];
  serie = M.agregarLectura(serie, t(-10), 100000);
  serie = M.agregarLectura(serie, t(-5), 50000);
  serie = M.agregarLectura(serie, t(-1), 70000);
  assert.equal(M.omnibus30d(serie, t(0)), 50000);
});

test('métricas: el omnibus de 30 días toma el precio vigente al inicio de la ventana', () => {
  const serie = [[minuto(-40), 50000], [minuto(-10), 90000], [minuto(-1), 70000]];
  assert.equal(M.omnibus30d(serie, t(0)), 50000);
});

test('métricas: promedio diario con forward fill (5 días a 100000 y 6 a 50000 = 72727 en centavos)', () => {
  const serie = [[minuto(-10), 100000], [minuto(-5), 50000]];
  assert.equal(M.promedioDiario(serie, t(0), null), 72727);
});

test('métricas: variación porcentual, oferta por objetivo y costo total', () => {
  const est = M.estadisticas([[minuto(-10), 100000], [minuto(-1), 85000]], t(0), { objetivo: 90000 });
  assert.equal(est.deltaPct, -15);
  assert.equal(est.enOferta, true);
  assert.equal(M.estadisticas([[0, 1000]], t(0), { envio: 100, impuestos: 50 }).costoTotal, 1150);
});

test('métricas: sin stock (-1) no cuenta como mínimo histórico', () => {
  assert.equal(M.minimoHistorico([[minuto(-10), 100000], [minuto(-5), -1]]), 100000);
});

test('métricas: evaluación de lecturas sospechosas', () => {
  const serie = [[minuto(-10), 100000], [minuto(-5), 50000]];
  assert.equal(M.evaluarLectura(serie, 10000).accion, 'por_verificar');
  assert.equal(M.evaluarLectura(serie, 10500, { p: 10000 }).accion, 'confirmar');
  assert.equal(M.evaluarLectura(serie, 40000).accion, 'aceptar');
  assert.equal(M.evaluarLectura(serie, -1).accion, 'aceptar');
});

test('métricas: recortar el historial conserva el precio vigente al inicio de la ventana', () => {
  const recortado = M.recortarHistorial([[minuto(-500), 7], [minuto(-50), 9]], t(0), 400);
  assert.equal(recortado[0][1], 7);
});

test('métricas: exportar CSV incluye una línea por lectura más el encabezado', () => {
  const csv = M.exportarCsv([[minuto(-1), 469900], [minuto(0), -1]], 2);
  assert.equal(csv.split('\n').length, 3);
});
