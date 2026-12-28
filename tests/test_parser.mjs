// Pruebas unitarias del parser de precios de la extensión (parser.js). Lo usan el detector de páginas, la
// captura visual y la lectura en el documento offscreen.
// Ejecutar desde la carpeta del proyecto:  node --test tests/test_parser.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extension = new URL('../extension-chrome/', import.meta.url);
await import(pathToFileURL(fileURLToPath(new URL('parser.js', extension))).href);
const P = globalThis.PPParser;

const monto = (texto, moneda) => P.parsearMonto(texto, moneda);
const minor = (texto, moneda) => monto(texto, moneda)?.minor ?? null;

test('formatos de precio por moneda', () => {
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

// Casos de la extensión anterior (alertas-precios): miles con puntos y texto elegido a mano.
test('precio dentro de un texto elegido a mano', () => {
  assert.equal(minor('1.000.000', 'MXN'), 100000000);
  assert.equal(minor('Precio: $1,299.00 MXN'), 129900);
  assert.equal(minor('\n  $ 849\n  IVA incluido 16%', 'MXN'), 84900);
  assert.equal(monto('gratis'), null);
});

test('cuotas, ahorros y textos sin precio no se leen como precio', () => {
  assert.equal(monto('12x $399'), null);
  assert.equal(monto('Ahorras $500'), null);
  assert.equal(monto('Envío gratis'), null);
});

test('disponibilidad de schema.org', () => {
  assert.equal(P.disponibilidadDe('https://schema.org/OutOfStock'), false);
  assert.equal(P.disponibilidadDe('https://schema.org/InStock'), true);
});
