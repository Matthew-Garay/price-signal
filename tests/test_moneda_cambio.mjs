// Pruebas unitarias de la conversión de precios entre monedas (extension-chrome/monedas/moneda-cambio.js).
// Ejecutar desde la carpeta del proyecto:  node --test tests/test_moneda_cambio.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extension = new URL('../extension-chrome/', import.meta.url);
await import(pathToFileURL(fileURLToPath(new URL('monedas/moneda-cambio.js', extension))).href);
const C = globalThis.PSMoneda;

// Tasas de ejemplo relativas a USD (base).
const VALORES = { USD: 1, MXN: 17.5, EUR: 0.9, JPY: 150 };

test('convierte de USD a MXN con dos decimales', () => {
  // 10.00 USD * 17.5 = 175.00 MXN -> 17500 en centavos
  const minor = C.convertirMinor({ minor: 1000, origen: 'USD', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 });
  assert.equal(minor, 17500);
});

test('convierte entre dos monedas no base usando la tasa cruzada', () => {
  // 17.50 MXN a EUR: 17.50 * (0.9 / 17.5) = 0.90 EUR
  const minor = C.convertirMinor({ minor: 1750, origen: 'MXN', destino: 'EUR', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 });
  assert.equal(minor, 90);
});

test('respeta los decimales de la moneda destino (JPY sin decimales)', () => {
  const minor = C.convertirMinor({ minor: 1000, origen: 'USD', destino: 'JPY', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 0 });
  assert.equal(minor, 1500);
});

test('redondea al centavo más cercano', () => {
  // 0.01 USD * 17.5 = 0.175 MXN -> 0.18 con redondeo (Math.round(17.5) = 18)
  const minor = C.convertirMinor({ minor: 1, origen: 'USD', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 });
  assert.equal(minor, 18);
});

test('misma moneda no convierte', () => {
  assert.equal(C.convertirMinor({ minor: 1000, origen: 'MXN', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
});

test('falta una tasa: no convierte', () => {
  assert.equal(C.convertirMinor({ minor: 1000, origen: 'USD', destino: 'ARS', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
});

test('precio agotado o sin valor: no convierte', () => {
  assert.equal(C.convertirMinor({ minor: -1, origen: 'USD', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
  assert.equal(C.convertirMinor({ minor: null, origen: 'USD', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
  assert.equal(C.convertirMinor({ minor: 0, origen: 'USD', destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
});

test('sin tasas o sin moneda de origen: no convierte', () => {
  assert.equal(C.convertirMinor({ minor: 1000, origen: 'USD', destino: 'MXN', valores: null, decimalesOrigen: 2, decimalesDestino: 2 }), null);
  assert.equal(C.convertirMinor({ minor: 1000, origen: null, destino: 'MXN', valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2 }), null);
});

test('la lista de monedas destino incluye las principales', () => {
  for (const m of ['USD', 'EUR', 'MXN', 'ARS', 'COP', 'CLP']) assert.ok(C.MONEDAS_DESTINO.includes(m), m);
});
