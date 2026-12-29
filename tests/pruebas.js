// Pruebas de Price Signal (extension-chrome/). Sin dependencias: solo Node 18 o superior.
// Ejecutar desde la raíz del proyecto:  node --test tests/pruebas.js
//
// Qué cubre:
//   1. Módulos puros: monedas, historial, almacén (con área falsa), exportación, heurística y estructurados,
//      selector, IA (sin red), alertas, cola y revisión (con dependencias falsas).
//   2. Service worker con un `chrome` simulado: mensajes, ajustes, productos, canales, tasas y respaldo.
//   3. Coherencia entre piezas: locales, claves de texto, mensajes entre páginas y service worker, campos de canal,
//      imports y exports de los módulos ES, manifest y content script.
// La extracción sobre DOM real (captcha, Shadow DOM, visibilidad) está en tests/tienda-prueba.html.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

// Node 18 no expone crypto.randomUUID como global; el service worker lo usa.
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const EXTENSION = new URL('../extension-chrome/', import.meta.url);
const ruta = (relativa) => fileURLToPath(new URL(relativa, EXTENSION));
const modulo = (relativa) => import(pathToFileURL(ruta(relativa)).href);
const leer = (relativa) => readFileSync(ruta(relativa), 'utf8');

// Módulos ES de la extensión.
const M = await modulo('extraccion/moneda.js');
const CM = await modulo('extraccion/moneda-cambio.js');
const H = await modulo('datos/historial.js');
const A = await modulo('datos/almacen.js');
const X = await modulo('datos/exportar.js');
const HEU = await modulo('extraccion/heuristica.js');
const EST = await modulo('extraccion/estructurados.js');
const SEL = await modulo('extraccion/selector.js');
const IA = await modulo('extraccion/ia.js');
const ALERTAS = await modulo('background/alertas.js');
const COLA = await modulo('background/cola.js');
const REVISION = await modulo('background/revision.js');

// ============================================================
// 1. Módulos puros
// ============================================================

// ---------- extraccion/moneda.js ----------

test('montos en formatos europeo, anglo y con espacios', () => {
  assert.deepEqual(M.parseMoneda('1.299,99 €'), { minor: 129999, moneda: 'EUR', decimales: 2 });
  assert.deepEqual(M.parseMoneda('$1,299.99', 'MXN'), { minor: 129999, moneda: 'MXN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('MX$ 4 699', null), { minor: 469900, moneda: 'MXN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('12,99', 'MXN'), { minor: 1299, moneda: 'MXN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('1 299,50', 'MXN'), { minor: 129950, moneda: 'MXN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('1\u00a0299,50 €', null), { minor: 129950, moneda: 'EUR', decimales: 2 });
  assert.deepEqual(M.parseMoneda('1,299.00', 'MXN'), { minor: 129900, moneda: 'MXN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('2.000.000', 'MXN'), { minor: 200000000, moneda: 'MXN', decimales: 2 });
});

test('monedas por código, símbolo y sin decimales', () => {
  assert.deepEqual(M.parseMoneda('¥12,800'), { minor: 12800, moneda: 'JPY', decimales: 0 });
  assert.deepEqual(M.parseMoneda('JPY 1.000'), { minor: 1000, moneda: 'JPY', decimales: 0 });
  assert.deepEqual(M.parseMoneda('S/ 120.50'), { minor: 12050, moneda: 'PEN', decimales: 2 });
  assert.deepEqual(M.parseMoneda('R$ 1.234,5'), { minor: 123450, moneda: 'BRL', decimales: 2 });
  assert.deepEqual(M.parseMoneda('AR$ 900'), { minor: 90000, moneda: 'ARS', decimales: 2 });
});

test('un "$" a secas no decide la moneda', () => {
  assert.deepEqual(M.parseMoneda('$ 500'), { minor: 50000, moneda: null, decimales: 2 });
  assert.deepEqual(M.parseMoneda('$ 500', 'USD'), { minor: 50000, moneda: 'USD', decimales: 2 });
});

test('entradas inválidas devuelven null', () => {
  assert.equal(M.parseMoneda('sin precio'), null);
  assert.equal(M.parseMoneda(''), null);
  assert.equal(M.parseMoneda(null), null);
  assert.equal(M.parseMoneda('0'), null);
  assert.equal(M.parseMoneda(-4), null);
  assert.equal(M.parseMoneda(NaN), null);
});

test('números directos se convierten con los decimales de la moneda', () => {
  assert.deepEqual(M.parseMoneda(19.99, 'USD'), { minor: 1999, moneda: 'USD', decimales: 2 });
  assert.deepEqual(M.parseMoneda(12800, 'JPY'), { minor: 12800, moneda: 'JPY', decimales: 0 });
});

test('aTexto da el número con los decimales de la moneda', () => {
  assert.equal(M.aTexto(129999, 'MXN'), '1299.99');
  assert.equal(M.aTexto(12800, 'JPY'), '12800');
  assert.equal(M.aTexto(1000, null), '10.00');
});

test('numeroGlobal devuelve una expresión nueva en cada llamada (no comparte lastIndex)', () => {
  assert.notEqual(M.numeroGlobal(), M.numeroGlobal());
});

// ---------- extraccion/moneda-cambio.js ----------

test('convertirMinor rechaza entradas sin tasa o no válidas', () => {
  assert.equal(CM.convertirMinor({ minor: 100, origen: 'USD', destino: 'MXN', valores: {}, decimalesOrigen: 2, decimalesDestino: 2 }), null);
  assert.equal(CM.convertirMinor({ minor: 0, origen: 'USD', destino: 'MXN', valores: { USD: 1, MXN: 17 }, decimalesOrigen: 2, decimalesDestino: 2 }), null);
  assert.equal(CM.convertirMinor({ minor: 100, origen: 'USD', destino: 'USD', valores: { USD: 1 }, decimalesOrigen: 2, decimalesDestino: 2 }), null);
});

// ---------- datos/historial.js ----------

test('agregarLectura solo guarda cambios de precio', () => {
  let serie = [];
  serie = H.agregarLectura(serie, 0, 100);
  serie = H.agregarLectura(serie, 60_000, 100);
  serie = H.agregarLectura(serie, 120_000, 200);
  assert.deepEqual(serie, [[0, 100], [2, 200]]);
});

test('una lectura en el mismo minuto reemplaza el punto y no deja duplicados', () => {
  // Caso de la versión anterior (metrics.js) que dejaba un punto duplicado: 200 y luego 100 en el mismo minuto.
  const serie = [[1, 100], [2, 200]];
  assert.deepEqual(H.agregarLectura(serie, 2 * 60_000 + 5, 100), [[1, 100]]);
  assert.deepEqual(H.agregarLectura(serie, 2 * 60_000 + 5, 300), [[1, 100], [2, 300]]);
});

test('sin stock (-1) entra al historial; 0, decimales, negativos y NaN no', () => {
  let serie = H.agregarLectura([], 0, 100);
  serie = H.agregarLectura(serie, 60_000, -1);
  assert.deepEqual(serie, [[0, 100], [1, -1]]);
  assert.deepEqual(H.agregarLectura(serie, 120_000, 0), serie);
  assert.deepEqual(H.agregarLectura(serie, 120_000, 12.5), serie);
  assert.deepEqual(H.agregarLectura(serie, 120_000, -7), serie);
  assert.deepEqual(H.agregarLectura(serie, NaN, 300), serie);
});

test('compactarLecturas ordena, quita repetidos y no modifica la entrada', () => {
  const lecturas = [
    { tMs: 3 * 60_000, precio: 500 },
    { tMs: 0, precio: 500 },
    { tMs: 60_000, precio: 400 },
    { tMs: 2 * 60_000, precio: 400 },
    { tMs: 4 * 60_000, precio: -1 },
  ];
  assert.deepEqual(H.compactarLecturas(lecturas), [[0, 500], [1, 400], [3, 500], [4, -1]]);
  assert.equal(lecturas[0].tMs, 3 * 60_000, 'la entrada no se modifica');
});

test('el historial sin stock no cuenta en mínimos ni máximos', () => {
  const serie = [[0, 500], [10, -1], [20, 400]];
  assert.equal(H.minimoHistorico(serie), 400);
  assert.equal(H.maximoHistorico(serie), 500);
});

test('estadisticas: costo total con envío e impuestos, y oferta contra el objetivo', () => {
  const ahora = 1_700_000_000_000;
  const serie = [[Math.floor((ahora - 2 * H.MS_DIA) / H.MS_MINUTO), 10000], [Math.floor((ahora - H.MS_DIA) / H.MS_MINUTO), 8000]];
  const e = H.estadisticas(serie, ahora, { objetivo: 9000, envio: 500, impuestos: 100 });
  assert.equal(e.actual, 8000);
  assert.equal(e.costoTotal, 8600);
  assert.equal(e.enOferta, true);
  assert.equal(e.minimo, 8000);
  assert.equal(e.maximo, 10000);
  const sinStock = H.estadisticas([[0, -1]], ahora, {});
  assert.equal(sinStock.sinStock, true);
  assert.equal(sinStock.costoTotal, null);
});

// ---------- datos/almacen.js (área falsa) ----------

function areaFalsa(inicial = {}) {
  const datos = { ...inicial };
  return {
    datos,
    async get(claves) {
      if (typeof claves === 'string') return { [claves]: datos[claves] };
      const respuesta = {};
      for (const [clave, defecto] of Object.entries(claves)) respuesta[clave] = datos[clave] !== undefined ? datos[clave] : defecto;
      return respuesta;
    },
    async set(obj) {
      Object.assign(datos, obj);
    },
  };
}

test('ajustes: valores por defecto y saneado al guardar', async () => {
  const area = areaFalsa();
  assert.deepEqual(await A.leerAjustes(area), A.AJUSTES_DEFECTO);
  const guardados = await A.guardarAjustes({ umbralCaida: 500, monedaDestino: 'usd', intervaloMin: 5, rearme: -4, basura: 1 }, area);
  assert.equal(guardados.umbralCaida, 90);
  assert.equal(guardados.monedaDestino, 'USD');
  assert.equal(guardados.intervaloMin, 60);
  assert.equal(guardados.rearme, 0);
  assert.equal('basura' in area.datos, false, 'las claves desconocidas no se guardan');
});

test('ajustes: moneda inválida vuelve a original y valores no numéricos a defecto', async () => {
  const area = areaFalsa();
  const ajustes = await A.guardarAjustes({ monedaDestino: 'pesos', umbralCaida: 'mucho' }, area);
  assert.equal(ajustes.monedaDestino, 'original');
  assert.equal(ajustes.umbralCaida, A.AJUSTES_DEFECTO.umbralCaida);
});

test('productos: lectura tolerante y escritura validada', async () => {
  const area = areaFalsa({ productos: 'roto' });
  assert.deepEqual(await A.leerProductos(area), []);
  await assert.rejects(A.guardarProductos({}, area), TypeError);
  await A.guardarProductos([{ id: 'a' }], area);
  assert.deepEqual(await A.leerProductos(area), [{ id: 'a' }]);
});

test('tasas: ida y vuelta, base incorrecta y vigencia de 24 horas', async () => {
  const area = areaFalsa();
  assert.equal(await A.leerTasas(area), null);
  await A.guardarTasas({ valores: { USD: 1, MXN: 17 }, fecha: 1000 }, area);
  assert.deepEqual(await A.leerTasas(area), { base: 'USD', fecha: 1000, valores: { USD: 1, MXN: 17 } });
  area.datos.tasas.base = 'EUR';
  assert.equal(await A.leerTasas(area), null);
  await assert.rejects(A.guardarTasas({ valores: {}, fecha: 'hoy' }, area), TypeError);
  assert.equal(A.tasasVigentes({ fecha: 0 }, A.MS_DIA_TASAS - 1), true);
  assert.equal(A.tasasVigentes({ fecha: 0 }, A.MS_DIA_TASAS), false);
  assert.equal(A.tasasVigentes(null, 0), false);
});

test('canales: guardar y leer sin cambiar la forma', async () => {
  const area = areaFalsa();
  assert.equal(await A.leerCanales(area), null);
  const canales = ALERTAS.sanearCanales({ ntfy: { activo: true, tema: 'precios' } });
  await A.guardarCanales(canales, area);
  assert.deepEqual(await A.leerCanales(area), canales);
  await assert.rejects(A.guardarCanales('no', area), TypeError);
});

test('las claves de almacenamiento y los ajustes son los de la versión anterior', () => {
  assert.equal(A.CLAVES.PRODUCTOS, 'productos');
  assert.equal(A.CLAVES.TASAS, 'tasas');
  assert.equal(A.CLAVES.CANALES, 'canales');
  assert.deepEqual(Object.keys(A.AJUSTES_DEFECTO).sort(), ['avisoCualquierCambio', 'escalarJs', 'idioma', 'intervaloMin', 'leerPaginasVistas', 'monedaDestino', 'rearme', 'sugerir', 'umbralCaida']);
});

// ---------- datos/exportar.js ----------

test('csvCampo escapa comillas y acepta vacíos', () => {
  assert.equal(X.csvCampo('Taza "grande"'), '"Taza ""grande"""');
  assert.equal(X.csvCampo(null), '""');
});

test('CSV del historial y de una tienda, con sin stock', () => {
  const producto = {
    nombre: 'Cafetera, 2 tazas',
    moneda: 'MXN',
    tiendas: [{ host: 'tienda.ejemplo', serie: [[27_000_000, 129900], [27_000_100, -1]] }],
  };
  const csv = X.csvHistorial([producto]).split('\n');
  assert.equal(csv[0], 'producto,tienda,fecha,precio');
  assert.equal(csv[1], `"Cafetera, 2 tazas","tienda.ejemplo",${new Date(27_000_000 * 60_000).toISOString()},1299.00`);
  assert.match(csv[2], /,sin stock$/);
  assert.equal(X.csvTienda(producto, producto.tiendas[0]).split('\n')[0], 'fecha,precio');
});

test('nombres de archivo sin acentos ni símbolos', () => {
  assert.equal(X.nombreArchivo('Cafetera Express 2000 ñandú!'), 'cafetera-express-2000-nandu');
  assert.equal(X.nombreArchivo('!!!'), 'producto');
  assert.equal(X.nombreArchivo('a'.repeat(100)).length, 60);
  assert.equal(X.fechaParaArchivo(new Date('2026-12-28T10:00:00Z')), '2026-12-28');
});

test('respaldo: ida y vuelta conserva la configuración', () => {
  const productos = [{
    nombre: 'Audífonos', imagen: 'https://img.ejemplo/a.jpg', moneda: 'MXN', objetivo: 99900, envio: 0, impuestos: 0,
    tags: ['audio'], kwOblig: [], kwExcl: ['usado'], identificador: '123',
    tiendas: [{ url: 'https://tienda.ejemplo/p', host: 'tienda.ejemplo', anclajes: [{ selector: '.precio', shadow: [], etiqueta: 'Precio', moneda: 'MXN' }], serie: [[1, 100]] }],
  }];
  const texto = JSON.stringify(X.crearRespaldo(productos, new Date('2026-12-28T00:00:00Z')));
  const v = X.validarRespaldo(texto);
  assert.equal(v.ok, true);
  assert.equal(v.omitidos, 0);
  assert.equal(v.productos[0].nombre, 'Audífonos');
  assert.deepEqual(v.productos[0].tiendas, [{ url: 'https://tienda.ejemplo/p', anclajes: [{ selector: '.precio', shadow: [], etiqueta: 'Precio', moneda: 'MXN' }] }]);
});

test('respaldo: rechaza formato, JSON roto, versión nueva y tamaño excesivo', () => {
  assert.equal(X.validarRespaldo('{roto').ok, false);
  assert.equal(X.validarRespaldo(JSON.stringify({ formato: 'otro', productos: [] })).ok, false);
  assert.match(X.validarRespaldo(JSON.stringify({ formato: 'price-signal-respaldo', version: 9, productos: [] })).motivo, /más nueva/);
  assert.match(X.validarRespaldo('x'.repeat(2_000_001)).motivo, /grande/);
  assert.equal(X.validarRespaldo(42).ok, false);
});

test('respaldo: sanea campos y omite lo que no sirve', () => {
  const datos = {
    formato: 'price-signal-respaldo', version: 3, productos: [
      { nombre: '  Tenis  ', moneda: 'XYZ', objetivo: -5, envio: -3, impuestos: 1.5, tags: ['a', 'a', '', ' b '],
        tiendas: [{ url: 'http://no-seguro.ejemplo' }, { url: 'https://ok.ejemplo/a' }, { url: 'https://ok.ejemplo/a' }],
        imagen: 'javascript:alert(1)', identificador: 'x'.repeat(100) },
      { nombre: 'Solo http', tiendas: [{ url: 'http://x.ejemplo' }] },
      { nombre: 'Sin tiendas' },
      { nombre: 'Anclajes', tiendas: [{ url: 'https://ok.ejemplo/b', anclajes: [{ selector: '' }, { selector: '.p', shadow: ['#h', 5], moneda: 'nope' }] }] },
    ],
  };
  const v = X.validarRespaldo(JSON.stringify(datos));
  assert.equal(v.ok, true);
  assert.equal(v.omitidos, 2);
  const [tenis, anclajes] = v.productos;
  assert.equal(tenis.nombre, 'Tenis');
  assert.equal(tenis.moneda, null);
  assert.equal(tenis.objetivo, null);
  assert.equal(tenis.envio, 0);
  assert.equal(tenis.impuestos, 0);
  assert.deepEqual(tenis.tags, ['a', 'b']);
  assert.equal(tenis.tiendas.length, 1, 'la URL repetida se quita y la http se descarta');
  assert.equal(tenis.imagen, '');
  assert.equal(tenis.identificador.length, 64);
  assert.deepEqual(anclajes.tiendas[0].anclajes, [{ selector: '.p', shadow: ['#h'], etiqueta: '', moneda: null }]);
});

test('respaldo: como máximo 15 productos y 5 tiendas por producto', () => {
  const productos = Array.from({ length: 17 }, (_, i) => ({
    nombre: `P${i}`, tiendas: Array.from({ length: 7 }, (_, j) => ({ url: `https://t${j}.ejemplo/${i}` })),
  }));
  const v = X.validarRespaldo(JSON.stringify({ formato: 'price-signal-respaldo', version: 3, productos }));
  assert.equal(v.productos.length, 15);
  assert.equal(v.omitidos, 2);
  assert.equal(v.productos[0].tiendas.length, 5);
});

// ---------- extraccion/heuristica.js y estructurados.js (partes puras) ----------

const candidato = (minor, extra = {}) => ({ precio: { minor, moneda: 'MXN', decimales: 2 }, nivel: 'comun', validado: true, ...extra });

test('elegirCandidato: validados primero, luego referencia, luego el primero', () => {
  assert.equal(HEU.elegirCandidato([]), null);
  assert.equal(HEU.elegirCandidato([candidato(100, { validado: false }), candidato(900)]).precio.minor, 900);
  assert.equal(HEU.elegirCandidato([candidato(100), candidato(900)]).precio.minor, 100);
  assert.equal(HEU.elegirCandidato([candidato(100), candidato(900)], 850).precio.minor, 900);
  assert.equal(HEU.elegirCandidato([candidato(100), candidato(900)], 400).precio.minor, 100);
});

test('elegirCandidato: sin stock solo gana si no hay ningún precio', () => {
  assert.equal(HEU.elegirCandidato([candidato(-1), candidato(500)]).precio.minor, 500);
  assert.equal(HEU.elegirCandidato([candidato(-1)]).precio.minor, -1);
  assert.equal(HEU.elegirCandidato([candidato(0), candidato(NaN), null]), null);
});

test('pareceCuota reconoce cuotas y ahorros; precioDeTextoLibre los descarta', () => {
  assert.equal(HEU.pareceCuota('12 MSI de $199'), true);
  assert.equal(HEU.pareceCuota('Ahorras $50'), true);
  assert.equal(HEU.pareceCuota('$1,299.00'), false);
  assert.equal(HEU.precioDeTextoLibre('3 pagos de $100'), null);
  assert.equal(HEU.precioDeTextoLibre('$100', 'MXN').minor, 10000);
});

test('disponibilidadDe reconoce schema.org y texto libre', () => {
  assert.equal(EST.disponibilidadDe('https://schema.org/OutOfStock'), false);
  assert.equal(EST.disponibilidadDe('SoldOut'), false);
  assert.equal(EST.disponibilidadDe('InStock'), true);
  assert.equal(EST.disponibilidadDe('texto cualquiera'), null);
  assert.equal(EST.disponibilidadDe(undefined), null);
});

test('parsearJsonLd ignora bloques rotos y nodosProducto encuentra productos anidados', () => {
  const objetos = EST.parsearJsonLd(['{roto', '{"@graph":[{"@type":"Product","name":"A"},{"@type":["Thing","https://schema.org/Product"],"name":"B"}]}']);
  assert.equal(objetos.length, 1);
  assert.deepEqual(EST.nodosProducto(objetos).map((p) => p.name), ['A', 'B']);
});

test('precioDeOferta: rangos y lowPrice no cuentan; priceSpecification sí', () => {
  assert.equal(EST.precioDeOferta({ lowPrice: '100', highPrice: '200', priceCurrency: 'MXN' }), null);
  assert.equal(EST.precioDeOferta({ price: '', priceCurrency: 'MXN' }), null);
  assert.deepEqual(EST.precioDeOferta({ priceSpecification: [{ price: '75.5', priceCurrency: 'eur' }] }), { minor: 7550, moneda: 'EUR', decimales: 2 });
  assert.equal(EST.precioDeOferta({ price: 99, priceCurrency: 'JPY' }).minor, 99);
});

test('datosDeProducto toma nombre, imagen e identificador', () => {
  assert.deepEqual(EST.datosDeProducto({ name: 'Taza', image: ['https://img.ejemplo/a.jpg'], gtin13: 7501234567890 }),
    { nombre: 'Taza', imagen: 'https://img.ejemplo/a.jpg', identificador: '7501234567890' });
  assert.equal(EST.datosDeProducto({ image: { url: 'https://x.ejemplo/b.png' } }).imagen, 'https://x.ejemplo/b.png');
});

// ---------- extraccion/selector.js (saneado de anclajes) ----------

test('sanearAnclajes acepta lo válido y descarta lo demás', () => {
  const salida = SEL.sanearAnclajes([
    { selector: '.p', shadow: ['#h', 3], etiqueta: 'Precio', moneda: 'MXN' },
    { selector: '' },
    null,
    { selector: 'x'.repeat(501) },
    { selector: '#otro', moneda: 'ZZZ' },
  ]);
  assert.deepEqual(salida, [
    { selector: '.p', shadow: ['#h'], etiqueta: 'Precio', moneda: 'MXN' },
    { selector: '#otro', shadow: [], etiqueta: '', moneda: null },
  ]);
  assert.deepEqual(SEL.sanearAnclajes('no es lista'), []);
  assert.equal(SEL.sanearAnclajes(Array.from({ length: 9 }, (_, i) => ({ selector: `#${i}` }))).length, SEL.MAX_ANCLAJES);
});

test('exportar usa la misma validación de anclajes (sin duplicar la lógica)', () => {
  const v = X.validarRespaldo(JSON.stringify({
    formato: 'price-signal-respaldo', version: 3,
    productos: [{ nombre: 'A', tiendas: [{ url: 'https://t.ejemplo/a', anclajes: [{ selector: '.p', moneda: 'MXN' }, { selector: '' }] }] }],
  }));
  assert.deepEqual(v.productos[0].tiendas[0].anclajes, [{ selector: '.p', shadow: [], etiqueta: '', moneda: 'MXN' }]);
});

// ---------- extraccion/ia.js (sin red) ----------

test('ajustesIaValidos: apagada por defecto y modelo validado', () => {
  assert.deepEqual(IA.ajustesIaValidos({}), { activa: false, modelo: 'claude-haiku-5-5' });
  assert.deepEqual(IA.ajustesIaValidos({ activa: 'si', modelo: 'Mal Modelo!' }), { activa: false, modelo: 'claude-haiku-5-5' });
  assert.deepEqual(IA.ajustesIaValidos({ activa: true, modelo: 'claude-sonnet-5-6' }), { activa: true, modelo: 'claude-sonnet-5-6' });
});

test('interpretarRespuesta: solo acepta índices de la lista', () => {
  const lista = ['$99', '$50'];
  assert.equal(IA.interpretarRespuesta('{"indice": 1}', lista).precio.minor, 5000);
  assert.equal(IA.interpretarRespuesta('Creo que es: {"indice": 0}', lista).precio.minor, 9900);
  assert.equal(IA.interpretarRespuesta('{"indice": null}', lista).ok, false);
  assert.match(IA.interpretarRespuesta('{"indice": 2}', lista).motivo, /no está en la lista/);
  assert.match(IA.interpretarRespuesta('{"indice": "0"}', lista).motivo, /no está en la lista/);
  assert.match(IA.interpretarRespuesta('{"indice": -1}', lista).motivo, /no está en la lista/);
  assert.match(IA.interpretarRespuesta('sin json', lista).motivo, /JSON válido/);
  assert.match(IA.interpretarRespuesta('{roto', lista).motivo, /JSON válido/);
});

test('construirPeticion: cabeceras del navegador, modelo y cuerpo acotado', () => {
  const { url, init } = IA.construirPeticion({ clave: 'sk-ant-x', fragmentos: ['$99'], modelo: 'claude-haiku-5-5' });
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.headers['x-api-key'], 'sk-ant-x');
  assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], 'true');
  const cuerpo = JSON.parse(init.body);
  assert.equal(cuerpo.max_tokens, 60);
  assert.match(cuerpo.messages[0].content, /0: \$99/);
});

// ---------- background/alertas.js ----------

const AJUSTES = { umbralCaida: 15, rearme: 0, avisoCualquierCambio: false, intervaloMin: 360, escalarJs: true };
const producto = (extra = {}) => ({
  id: 'p1', nombre: 'Cafetera', moneda: 'MXN', objetivo: null, rearme: -1, activos: {}, ultimoAviso: {},
  tiendas: [{ id: 't1', host: 'tienda.ejemplo', url: 'https://tienda.ejemplo/p', serie: [[0, 1000], [1, 900]], ultimo: { minor: 900 } }],
  ...extra,
});
const antes = (extra = {}) => ({ minimo: 1000, actual: 1000, sinStockIds: new Set(), imagenCambio: false, ...extra });

test('objetivo y nuevo mínimo se avisan al entrar, y no se repiten', () => {
  const p = producto({ objetivo: 950 });
  const primera = ALERTAS.evaluarAlertas(p, antes(), AJUSTES, 10);
  assert.deepEqual(primera.map((a) => a.tipo), ['objetivo', 'nuevo-minimo']);
  assert.match(primera[0].texto, /9\.00/);
  assert.deepEqual(ALERTAS.evaluarAlertas(p, antes({ actual: 900, minimo: 900 }), AJUSTES, 20), []);
});

test('caída por encima del umbral genera aviso con porcentaje', () => {
  const p = producto({ tiendas: [{ id: 't1', host: 'tienda.ejemplo', url: 'https://tienda.ejemplo/p', serie: [], ultimo: { minor: 800 } }] });
  const caida = ALERTAS.evaluarAlertas(p, antes({ actual: 1000 }), AJUSTES, 10).find((a) => a.tipo === 'caida');
  assert.ok(caida);
  assert.equal(caida.titulo, 'Bajó 20%');
});

test('caída menor al umbral no avisa; el umbral del producto manda', () => {
  const p = producto({ umbralCaida: 5 });
  assert.ok(ALERTAS.evaluarAlertas(p, antes({ actual: 1000 }), AJUSTES, 10).some((a) => a.tipo === 'caida'));
  assert.equal(ALERTAS.evaluarAlertas(producto(), antes({ actual: 950 }), AJUSTES, 10).some((a) => a.tipo === 'caida'), false);
});

test('rearme repite un estado activo cuando pasa el tiempo', () => {
  const p = producto({ objetivo: 950, rearme: 60 });
  ALERTAS.evaluarAlertas(p, antes(), AJUSTES, 0);
  assert.deepEqual(ALERTAS.evaluarAlertas(p, antes({ actual: 900 }), AJUSTES, 30 * 60_000), []);
  assert.deepEqual(ALERTAS.evaluarAlertas(p, antes({ actual: 900 }), AJUSTES, 61 * 60_000).map((a) => a.tipo), ['objetivo', 'nuevo-minimo']);
});

test('aviso de cualquier cambio solo si el ajuste está activo', () => {
  assert.equal(ALERTAS.evaluarAlertas(producto(), antes({ actual: 950 }), AJUSTES, 1).some((a) => a.tipo === 'cambio'), false);
  assert.ok(ALERTAS.evaluarAlertas(producto(), antes({ actual: 950 }), { ...AJUSTES, avisoCualquierCambio: true }, 1).some((a) => a.tipo === 'cambio'));
});

test('volver al stock y cambio de imagen', () => {
  assert.ok(ALERTAS.evaluarAlertas(producto(), antes({ sinStockIds: new Set(['t1']) }), AJUSTES, 1).some((a) => a.tipo === 'stock'));
  assert.deepEqual(ALERTAS.evaluarAlertas(producto(), antes({ imagenCambio: true, minimo: 900 }), AJUSTES, 1).map((a) => a.tipo), ['imagen']);
});

test('precio más bajo ignora agotados y urlMasBarata elige la mejor tienda', () => {
  const p = producto({ tiendas: [
    { id: 'a', url: 'https://a.ejemplo/p', host: 'a.ejemplo', serie: [], ultimo: { minor: -1 } },
    { id: 'b', url: 'https://b.ejemplo/p', host: 'b.ejemplo', serie: [], ultimo: { minor: 700 } },
    { id: 'c', url: 'https://c.ejemplo/p', host: 'c.ejemplo', serie: [], ultimo: { minor: 800 } },
  ] });
  assert.equal(ALERTAS.precioMasBajo(p).id, 'b');
  assert.equal(ALERTAS.urlMasBarata(p), 'https://b.ejemplo/p');
});

test('sanearCanales: el navegador viene encendido y los externos apagados', () => {
  const c = ALERTAS.sanearCanales(undefined);
  assert.equal(c.navegador.activo, true);
  assert.equal(c.ntfy.activo, false);
  assert.equal(c.ntfy.servidor, 'https://ntfy.sh');
  assert.equal(c.resend.remitente, 'onboarding@resend.dev');
});

test('sanearCanales: recorta textos y no acepta tipos raros', () => {
  const c = ALERTAS.sanearCanales({ ntfy: { activo: 'si', tema: '  mis-precios  ', servidor: 12 }, telegram: { token: 'x'.repeat(500) } });
  assert.equal(c.ntfy.activo, false);
  assert.equal(c.ntfy.tema, 'mis-precios');
  assert.equal(c.ntfy.servidor, 'https://ntfy.sh');
  assert.equal(c.telegram.token.length, 100);
});

const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1234';
const CLAVE = 're_abcdefghijk123456';
const APPS = 'https://script.google.com/macros/s/AKfycbxABCDEFGHIJKLMNOPQRSTUV/exec';
const AVISO = { tipo: 'objetivo', titulo: 'Llegó', texto: 'Cafetera a $9.00', url: 'https://tienda.ejemplo/p' };

function fetchFalso(respuesta) {
  const llamadas = [];
  const fn = async (url, init) => {
    llamadas.push({ url, init });
    if (respuesta instanceof Error) throw respuesta;
    return new Response(respuesta.cuerpo ?? '', { status: respuesta.status ?? 200 });
  };
  fn.llamadas = llamadas;
  return fn;
}

test('validarConfiguracion rechaza formatos incorrectos con un motivo claro', () => {
  assert.match(ALERTAS.validarConfiguracion('ntfy', { servidor: 'http://x.ejemplo', tema: 'a' }), /https/);
  assert.match(ALERTAS.validarConfiguracion('ntfy', { servidor: 'https://ntfy.sh', tema: 'con espacios' }), /tema/);
  assert.match(ALERTAS.validarConfiguracion('telegram', { token: 'malo', chatId: '1' }), /token/);
  assert.match(ALERTAS.validarConfiguracion('telegram', { token: TOKEN, chatId: 'x y' }), /chat/);
  assert.match(ALERTAS.validarConfiguracion('appsScript', { url: 'https://example.com/exec' }), /Apps Script/);
  assert.match(ALERTAS.validarConfiguracion('resend', { clave: 'nope', para: 'a@b.co', remitente: 'a@b.co' }), /clave/);
  assert.match(ALERTAS.validarConfiguracion('resend', { clave: CLAVE, para: 'sin-arroba', remitente: 'a@b.co' }), /destino/);
  assert.equal(ALERTAS.validarConfiguracion('ntfy', { servidor: 'https://ntfy.sh', tema: 'precios' }), null);
  assert.equal(ALERTAS.validarConfiguracion('navegador', {}), null);
  assert.match(ALERTAS.validarConfiguracion('sms', {}), /desconocido/);
});

test('ntfy envía JSON al servidor con el tema y el enlace', async () => {
  const fetchImpl = fetchFalso({ status: 200 });
  const r = await ALERTAS.enviarCanal('ntfy', { servidor: 'https://ntfy.sh/', tema: 'precios' }, AVISO, { fetchImpl });
  assert.deepEqual(r, { canal: 'ntfy', ok: true });
  const { url, init } = fetchImpl.llamadas[0];
  assert.equal(url, 'https://ntfy.sh/');
  const cuerpo = JSON.parse(init.body);
  assert.equal(cuerpo.topic, 'precios');
  assert.equal(cuerpo.click, 'https://tienda.ejemplo/p');
  assert.equal(init.credentials, 'omit');
});

test('Telegram: el token va en la URL, pero no aparece en el motivo de error', async () => {
  const fetchImpl = fetchFalso({ status: 401, cuerpo: JSON.stringify({ ok: false, description: `Unauthorized: bot ${TOKEN} no válido` }) });
  const r = await ALERTAS.enviarCanal('telegram', { token: TOKEN, chatId: '-100123456' }, AVISO, { fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(fetchImpl.llamadas[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.equal(r.motivo.includes(TOKEN), false);
  assert.match(r.motivo, /\[oculto\]/);
});

test('Telegram: envío correcto', async () => {
  const fetchImpl = fetchFalso({ status: 200, cuerpo: '{"ok":true}' });
  const r = await ALERTAS.enviarCanal('telegram', { token: TOKEN, chatId: '@mi_canal' }, AVISO, { fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(fetchImpl.llamadas[0].init.body).chat_id, '@mi_canal');
});

test('Resend: la clave no aparece en errores de red', async () => {
  const fetchImpl = fetchFalso(new Error(`fallo al conectar usando ${CLAVE}`));
  const r = await ALERTAS.enviarCanal('resend', { clave: CLAVE, para: 'yo@correo.ejemplo', remitente: 'onboarding@resend.dev' }, AVISO, { fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(r.motivo.includes(CLAVE), false);
  assert.match(r.motivo, /No se pudo conectar con Resend/);
});

test('Resend: envío correcto con cabecera Bearer', async () => {
  const fetchImpl = fetchFalso({ status: 200, cuerpo: '{"id":"x"}' });
  const r = await ALERTAS.enviarCanal('resend', { clave: CLAVE, para: 'yo@correo.ejemplo', remitente: 'onboarding@resend.dev' }, AVISO, { fetchImpl });
  assert.equal(r.ok, true);
  const { url, init } = fetchImpl.llamadas[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.headers.authorization, `Bearer ${CLAVE}`);
  assert.deepEqual(JSON.parse(init.body).to, ['yo@correo.ejemplo']);
});

test('Apps Script: POST JSON a la URL configurada', async () => {
  const fetchImpl = fetchFalso({ status: 200, cuerpo: 'ok' });
  const r = await ALERTAS.enviarCanal('appsScript', { url: APPS }, AVISO, { fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(fetchImpl.llamadas[0].url, APPS);
  assert.equal(JSON.parse(fetchImpl.llamadas[0].init.body).titulo, 'Llegó');
});

test('enviarAlerta: solo canales encendidos, y los externos no reciben el aviso de imagen', async () => {
  const fetchImpl = fetchFalso({ status: 200 });
  const canales = { ntfy: { activo: true, servidor: 'https://ntfy.sh', tema: 'precios' } };
  const notificados = [];
  const deps = { fetchImpl, notificar: async (a) => notificados.push(a.titulo) };
  const enviados = await ALERTAS.enviarAlerta(AVISO, canales, deps);
  assert.deepEqual(enviados.map((e) => e.canal), ['navegador', 'ntfy']);
  assert.equal(notificados.length, 1);
  const imagen = await ALERTAS.enviarAlerta({ tipo: 'imagen', titulo: 'x', texto: 'y', url: '' }, canales, deps);
  assert.deepEqual(imagen.map((e) => e.canal), ['navegador']);
});

test('navegador sin función de notificar devuelve error y no lanza', async () => {
  const r = await ALERTAS.enviarCanal('navegador', {}, AVISO, {});
  assert.equal(r.ok, false);
});

test('probarCanal usa un aviso fijo y no datos de productos', async () => {
  const fetchImpl = fetchFalso({ status: 200 });
  await ALERTAS.probarCanal('ntfy', { ntfy: { activo: false, servidor: 'https://ntfy.sh', tema: 'precios' } }, { fetchImpl });
  const cuerpo = JSON.parse(fetchImpl.llamadas[0].init.body);
  assert.equal(cuerpo.title, 'Price Signal: prueba');
  assert.equal(cuerpo.click, undefined);
});

test('contarOfertas cuenta solo ofertas de precio, y redactar quita secretos y acorta', () => {
  assert.equal(ALERTAS.contarOfertas([{ tipo: 'caida' }, { tipo: 'imagen' }, { tipo: 'objetivo' }, { tipo: 'cambio' }]), 2);
  assert.equal(ALERTAS.redactar('a SECRETO b SECRETO', ['SECRETO']), 'a [oculto] b [oculto]');
  assert.equal(ALERTAS.redactar('x'.repeat(1000)).length, 300);
});

// ---------- background/cola.js ----------

test('la cola ejecuta en orden y sigue después de un error', async () => {
  const encolar = COLA.crearCola();
  const orden = [];
  const a = encolar(async () => { await COLA.pausa(20); orden.push('a'); return 1; });
  const b = encolar(async () => { throw new Error('fallo'); });
  const c = encolar(async () => { orden.push('c'); return 3; });
  assert.equal(await a, 1);
  await assert.rejects(b, /fallo/);
  assert.equal(await c, 3);
  assert.deepEqual(orden, ['a', 'c']);
});

// ---------- background/revision.js ----------

test('evaluarLectura: caída mayor a 70 % espera confirmación', () => {
  const serie = [[0, 10000]];
  const primera = REVISION.evaluarLectura(serie, 2000, null);
  assert.equal(primera.accion, 'por_verificar');
  assert.equal(REVISION.evaluarLectura(serie, 2100, primera.pendiente).accion, 'confirmar');
  assert.equal(REVISION.evaluarLectura(serie, -1).accion, 'aceptar');
});

test('aplicarLectura: sin validar, moneda distinta y palabras clave no guardan el precio', () => {
  const t = 1_700_000_000_000;
  const p = producto({ tiendas: [{ id: 'x', url: 'https://x.ejemplo/p', host: 'x.ejemplo', serie: [], pendiente: null, ultimo: null, estado: 'pendiente', motivo: '' }], moneda: 'MXN' });
  const tienda = p.tiendas[0];
  REVISION.aplicarLectura(p, tienda, { ok: true, precio: { minor: 100, moneda: 'MXN' }, validado: false }, t);
  assert.equal(tienda.estado, 'sin verificar');
  REVISION.aplicarLectura(p, tienda, { ok: true, precio: { minor: 100, moneda: 'USD' }, validado: true }, t);
  assert.equal(tienda.estado, 'moneda distinta');
  p.kwExcl = ['usado'];
  REVISION.aplicarLectura(p, tienda, { ok: true, precio: { minor: 100, moneda: 'MXN' }, validado: true, datos: { nombre: 'Cafetera USADO' } }, t);
  assert.equal(tienda.estado, 'sin coincidencia');
  assert.deepEqual(tienda.serie, []);
  REVISION.aplicarLectura(p, tienda, { ok: true, precio: { minor: 1500, moneda: 'MXN' }, validado: true, datos: { nombre: 'Cafetera' }, nivel: 'json-ld' }, t);
  assert.equal(tienda.estado, 'ok');
  assert.deepEqual(tienda.serie, [[Math.floor(t / 60000), 1500]]);
});

test('aplicarLectura: montos pendientes se convierten cuando llega la moneda', () => {
  const p = { id: 'm', nombre: 'x', moneda: null, tiendas: [], montosPendientes: { objetivo: 1299.5, envio: 10 } };
  const tienda = { id: 'z', url: 'https://z.ejemplo/', host: 'z.ejemplo', serie: [], pendiente: null, ultimo: null, estado: '', motivo: '' };
  p.tiendas.push(tienda);
  REVISION.aplicarLectura(p, tienda, { ok: true, precio: { minor: 500, moneda: 'MXN' }, validado: true }, 1);
  assert.equal(p.objetivo, 129950);
  assert.equal(p.envio, 1000);
  assert.equal(p.montosPendientes, undefined);
});

test('aMinor y objetivoAMinor respetan los decimales (JPY sin centavos)', () => {
  assert.equal(REVISION.aMinor('12.5', 'MXN'), 1250);
  assert.equal(REVISION.aMinor('12', 'JPY'), 12);
  assert.equal(REVISION.aMinor('', 'MXN'), null);
  assert.equal(REVISION.aMinor('0', 'MXN'), null);
  assert.equal(REVISION.aMinor('0', 'MXN', true), 0);
  assert.equal(REVISION.objetivoAMinor('-3', 'MXN'), null);
});

function depsFalsos(productos, extra = {}) {
  const guardados = [];
  const emitidos = [];
  const llamadas = { descargar: 0 };
  const deps = {
    leerProductos: async () => structuredClone(productos),
    guardarProductos: async (lista) => {
      guardados.push(structuredClone(lista));
    },
    leerAjustes: async () => ({ ...AJUSTES, rearme: 0 }),
    tienePermiso: async () => true,
    permitidoPorRobots: async () => true,
    descargar: async () => {
      llamadas.descargar++;
      return { html: '<html></html>', muro: false };
    },
    leerHtml: async () => ({ ok: true, precio: { minor: 1500, moneda: 'MXN', decimales: 2 }, nivel: 'json-ld', validado: true, disponible: null, datos: { nombre: 'Cafetera' } }),
    leerEnVentana: async () => ({ ok: false, motivo: 'no' }),
    leerEnPestana: async () => ({ ok: false, motivo: 'no' }),
    emitir: async (p, alertas) => emitidos.push(alertas.map((a) => a.tipo)),
    ahora: () => 1_700_000_000_000,
    aleatorio: () => 0,
    ...extra,
  };
  return { deps, guardados, emitidos, llamadas };
}

const tiendaNueva = (extra = {}) => ({ id: 't1', url: 'https://tienda.ejemplo/p', host: 'tienda.ejemplo', serie: [], ultimo: null, estado: '', motivo: '', pendiente: null, ...extra });

test('revisarProducto: lee, guarda, programa y no avisa si no hay alertas', async () => {
  const lista = [{ id: 'p1', nombre: 'Cafetera', moneda: 'MXN', objetivo: null, rearme: -1, activos: {}, ultimoAviso: {}, tiendas: [tiendaNueva({ estado: 'pendiente' })] }];
  const { deps, guardados, emitidos } = depsFalsos(lista);
  const r = await REVISION.revisarProducto('p1', {}, deps);
  assert.equal(r.ok, true);
  assert.equal(r.producto.tiendas[0].estado, 'ok');
  assert.equal(r.producto.proximaRevision, 1_700_000_000_000 + 360 * 60_000);
  assert.equal(guardados.length, 1);
  assert.deepEqual(emitidos, []);
});

test('revisarProducto: objetivo alcanzado llega a emitir', async () => {
  const lista = [{ id: 'p1', nombre: 'Cafetera', moneda: 'MXN', objetivo: 2000, rearme: -1, activos: {}, ultimoAviso: {}, tiendas: [tiendaNueva({ estado: 'pendiente' })] }];
  const { deps, emitidos } = depsFalsos(lista);
  await REVISION.revisarProducto('p1', {}, deps);
  assert.deepEqual(emitidos, [['objetivo']]);
});

test('revisarProducto: sin permiso no descarga nada', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva()] }];
  const { deps, llamadas, guardados } = depsFalsos(lista, { tienePermiso: async () => false });
  const r = await REVISION.revisarProducto('p1', {}, deps);
  assert.equal(r.producto.tiendas[0].estado, 'sin permiso');
  assert.equal(llamadas.descargar, 0);
  assert.equal(guardados.length, 1);
});

test('revisarProducto: robots.txt prohibido queda como bloqueado y no descarga', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva()] }];
  const { deps, llamadas } = depsFalsos(lista, { permitidoPorRobots: async () => false });
  const r = await REVISION.revisarProducto('p1', {}, deps);
  assert.equal(r.producto.tiendas[0].estado, 'bloqueado');
  assert.equal(llamadas.descargar, 0);
});

test('revisarProducto: HTML sin precio y JavaScript activado abre la ventana', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva()] }];
  let ventana = 0;
  const { deps } = depsFalsos(lista, {
    leerHtml: async () => ({ ok: false, motivo: 'sin precio' }),
    leerEnVentana: async () => {
      ventana++;
      return { ok: true, precio: { minor: 700, moneda: 'MXN', decimales: 2 }, nivel: 'comun', validado: true, datos: {} };
    },
  });
  const r = await REVISION.revisarProducto('p1', {}, deps);
  assert.equal(ventana, 1);
  assert.equal(r.producto.tiendas[0].ultimo.minor, 700);
});

test('revisarProducto: muro de inicio de sesión sin precio queda bloqueado', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva()] }];
  const { deps } = depsFalsos(lista, {
    descargar: async () => ({ html: '<html></html>', muro: true }),
    leerHtml: async () => ({ ok: false, motivo: 'sin precio' }),
    leerEnVentana: async () => ({ ok: false, motivo: 'sin precio' }),
  });
  const r = await REVISION.revisarProducto('p1', {}, deps);
  assert.equal(r.producto.tiendas[0].estado, 'bloqueado');
});

test('revisarProducto: lectura de pestaña sin fuente confiable no cambia la tienda', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva({ estado: 'pendiente' })] }];
  const { deps } = depsFalsos(lista, {
    leerEnPestana: async () => ({ ok: true, precio: { minor: 500, moneda: 'MXN', decimales: 2 }, nivel: 'comun', validado: true, datos: {} }),
  });
  const r = await REVISION.revisarProducto('p1', { tiendaId: 't1', tabId: 9, soloConfiables: true }, deps);
  assert.equal(r.producto.tiendas[0].estado, 'pendiente');
  assert.equal(r.producto.tiendas[0].ultimo, null);
});

test('revisarVencidos: solo los vencidos, como mucho 5 por ejecución', async () => {
  const lista = Array.from({ length: 7 }, (_, i) => ({
    id: `p${i}`, nombre: `P${i}`, moneda: 'MXN', rearme: -1, activos: {}, ultimoAviso: {}, proximaRevision: i === 6 ? 9e15 : i,
    tiendas: [tiendaNueva({ id: `t${i}`, url: `https://t${i}.ejemplo/p`, host: `t${i}.ejemplo` })],
  }));
  const { deps, llamadas } = depsFalsos(lista);
  const n = await REVISION.revisarVencidos(deps);
  assert.equal(n, 5);
  assert.equal(llamadas.descargar, 5);
});

test('programarSiguiente: el intervalo del producto manda sobre el global, con variación', () => {
  const p = { intervaloMin: 60 };
  REVISION.programarSiguiente(p, { intervaloMin: 360 }, 0, () => 0.5);
  assert.ok(Math.abs(p.proximaRevision - 60 * 60_000 * 1.05) < 1);
});

// ---------- Casos de las pruebas anteriores de monedas y métricas (versión anterior) ----------

const VALORES = { USD: 1, MXN: 17.5, EUR: 0.9, JPY: 150 };
const conversion = (args) => CM.convertirMinor({ valores: VALORES, decimalesOrigen: 2, decimalesDestino: 2, ...args });

test('conversión: USD a MXN, cruzada entre no base, JPY, redondeo y casos sin resultado', () => {
  assert.equal(conversion({ minor: 1000, origen: 'USD', destino: 'MXN' }), 17500);
  assert.equal(conversion({ minor: 1750, origen: 'MXN', destino: 'EUR' }), 90);
  assert.equal(conversion({ minor: 1000, origen: 'USD', destino: 'JPY', decimalesDestino: 0 }), 1500);
  assert.equal(conversion({ minor: 1, origen: 'USD', destino: 'MXN' }), 18);
  assert.equal(conversion({ minor: 1000, origen: 'MXN', destino: 'MXN' }), null);
  assert.equal(conversion({ minor: 1000, origen: 'USD', destino: 'ARS' }), null);
  assert.equal(conversion({ minor: -1, origen: 'USD', destino: 'MXN' }), null);
  assert.equal(conversion({ minor: null, origen: 'USD', destino: 'MXN' }), null);
  assert.equal(conversion({ minor: 0, origen: 'USD', destino: 'MXN' }), null);
  assert.equal(conversion({ minor: 1000, origen: 'USD', destino: 'MXN', valores: null }), null);
  assert.equal(conversion({ minor: 1000, origen: null, destino: 'MXN' }), null);
});

test('monedas destino incluyen las principales', () => {
  for (const moneda of ['USD', 'EUR', 'MXN', 'ARS', 'COP', 'CLP']) assert.ok(CM.MONEDAS_DESTINO.includes(moneda), moneda);
});

const DIA = 86400000;
const AHORA = Date.UTC(2026, 11, 23);
const tiempo = (dias) => AHORA + dias * DIA;
const minutoDe = (dias) => Math.floor(tiempo(dias) / 60000);

test('historial: el omnibus de 30 días excluye la lectura actual y toma el precio vigente al inicio', () => {
  let serie = [];
  serie = H.agregarLectura(serie, tiempo(-10), 100000);
  serie = H.agregarLectura(serie, tiempo(-5), 50000);
  serie = H.agregarLectura(serie, tiempo(-1), 70000);
  assert.equal(H.omnibus30d(serie, tiempo(0)), 50000);
  const fija = [[minutoDe(-40), 50000], [minutoDe(-10), 90000], [minutoDe(-1), 70000]];
  assert.equal(H.omnibus30d(fija, tiempo(0)), 50000);
});

test('historial: promedio diario con relleno hacia adelante (5 días a 100000 y 6 a 50000 = 72727)', () => {
  assert.equal(H.promedioDiario([[minutoDe(-10), 100000], [minutoDe(-5), 50000]], tiempo(0), null), 72727);
});

test('historial: sin stock no cuenta como mínimo; recortar conserva el precio vigente al inicio de la ventana', () => {
  assert.equal(H.minimoHistorico([[minutoDe(-10), 100000], [minutoDe(-5), -1]]), 100000);
  assert.equal(H.recortarHistorial([[minutoDe(-500), 7], [minutoDe(-50), 9]], tiempo(0), 400)[0][1], 7);
});

test('historial: variación porcentual, oferta por objetivo y costo total', () => {
  const e = H.estadisticas([[minutoDe(-10), 100000], [minutoDe(-1), 85000]], tiempo(0), { objetivo: 90000 });
  assert.equal(e.deltaPct, -15);
  assert.equal(e.enOferta, true);
  assert.equal(H.estadisticas([[0, 1000]], tiempo(0), { envio: 100, impuestos: 50 }).costoTotal, 1150);
});

test('revisión: lecturas sospechosas por caída fuerte, confirmación, aceptación y sin stock', () => {
  const serie = [[minutoDe(-10), 100000], [minutoDe(-5), 50000]];
  assert.equal(REVISION.evaluarLectura(serie, 10000).accion, 'por_verificar');
  assert.equal(REVISION.evaluarLectura(serie, 10500, { p: 10000 }).accion, 'confirmar');
  assert.equal(REVISION.evaluarLectura(serie, 40000).accion, 'aceptar');
  assert.equal(REVISION.evaluarLectura(serie, -1).accion, 'aceptar');
});

test('exportación: CSV de una tienda con una línea por lectura más el encabezado', () => {
  const csv = X.csvTienda({ nombre: 'Producto', moneda: 'MXN' }, { serie: [[minutoDe(-1), 469900], [minutoDe(0), -1]] });
  assert.equal(csv.split('\n').length, 3);
});

// ============================================================
// 2. Service worker con chrome simulado
// ============================================================

function areaChrome() {
  const datos = {};
  return {
    datos,
    async get(clave) {
      if (clave === null || clave === undefined) return { ...datos };
      if (typeof clave === 'string') return { [clave]: datos[clave] };
      const salida = {};
      for (const [k, def] of Object.entries(clave)) salida[k] = datos[k] !== undefined ? datos[k] : def;
      return salida;
    },
    async set(obj) {
      Object.assign(datos, structuredClone(obj));
    },
    async remove(claves) {
      for (const k of [].concat(claves)) delete datos[k];
    },
    async clear() {
      for (const k of Object.keys(datos)) delete datos[k];
    },
  };
}

const oyentes = { mensaje: null, alarma: null, clic: null, instalado: null };
const notificaciones = [];
const permisos = { concedido: false };
const local = areaChrome();
const sesion = areaChrome();
const sincronizado = areaChrome();
const llamadasFetch = [];

globalThis.chrome = {
  storage: { local, session: sesion, sync: sincronizado },
  runtime: {
    onInstalled: { addListener: (f) => { oyentes.instalado = f; } },
    onMessage: { addListener: (f) => { oyentes.mensaje = f; } },
    onStartup: { addListener() {} },
    getURL: (r) => `chrome-extension://prueba/${r}`,
    getContexts: async () => [],
    sendMessage: async () => ({ ok: false, motivo: 'sin lector en la prueba' }),
  },
  alarms: {
    get: async () => ({ name: 'latido' }),
    create: async () => {},
    onAlarm: { addListener: (f) => { oyentes.alarma = f; } },
  },
  contextMenus: { removeAll: (cb) => cb && cb(), create() {}, onClicked: { addListener() {} } },
  permissions: { contains: async () => permisos.concedido },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  notifications: {
    create: async (id, opciones) => {
      notificaciones.push({ id, opciones });
    },
    onClicked: { addListener: (f) => { oyentes.clic = f; } },
    clear: async () => {},
  },
  tabs: { query: async () => [], get: async () => ({ status: 'complete' }), create: async () => {}, onUpdated: { addListener() {}, removeListener() {} } },
  windows: { create: async () => ({ id: 1, tabs: [{ id: 2 }] }), remove: async () => {} },
  offscreen: { createDocument: async () => {}, closeDocument: async () => {} },
  scripting: { executeScript: async () => [{ result: { ok: false } }] },
  i18n: { getMessage: () => '' },
};

const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  llamadasFetch.push({ url: String(url), init });
  if (String(url).includes('open.er-api.com')) {
    return new Response(JSON.stringify({ result: 'success', rates: { USD: 1, MXN: 17.5 } }), { status: 200 });
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};

// La red queda simulada durante todas las pruebas: nunca se llama a un servicio real.
after(() => {
  globalThis.fetch = fetchOriginal;
});

await modulo('background/service-worker.js');

function enviar(mensaje, remitente = {}) {
  return new Promise((resolver, rechazar) => {
    const respuesta = oyentes.mensaje(mensaje, remitente, resolver);
    assert.equal(respuesta, true, 'el listener debe responder de forma asíncrona');
    setTimeout(() => rechazar(new Error('sin respuesta')), 5000);
  });
}

test('el service worker registra todos los listeners', () => {
  assert.equal(typeof oyentes.mensaje, 'function');
  assert.equal(typeof oyentes.alarma, 'function');
  assert.equal(typeof oyentes.clic, 'function');
  assert.equal(typeof oyentes.instalado, 'function');
});

test('listar devuelve productos y ajustes por defecto', async () => {
  const r = await enviar({ tipo: 'listar' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.productos, []);
  assert.equal(r.ajustes.umbralCaida, 15);
  assert.equal(r.ajustes.monedaDestino, 'original');
});

test('ajustes sanea y responde con los ajustes completos', async () => {
  const r = await enviar({ tipo: 'ajustes', cambios: { umbralCaida: 500, monedaDestino: 'usd', basura: 1 } });
  assert.equal(r.ok, true);
  assert.equal(r.ajustes.umbralCaida, 90);
  assert.equal(r.ajustes.monedaDestino, 'USD');
  assert.equal('basura' in local.datos, false);
});

test('agregar sin https rechaza; con https crea el producto y lo marca sin permiso', async () => {
  const mal = await enviar({ tipo: 'agregar', datos: { url: 'http://tienda.ejemplo/p', nombre: 'X' } });
  assert.equal(mal.ok, false);
  const bien = await enviar({ tipo: 'agregar', datos: { url: 'https://tienda.ejemplo/p', nombre: 'Cafetera', moneda: 'MXN', objetivo: 900 } });
  assert.equal(bien.ok, true);
  const lista = await enviar({ tipo: 'listar' });
  assert.equal(lista.productos.length, 1);
  assert.equal(lista.productos[0].tiendas[0].estado, 'sin permiso');
  assert.equal(lista.productos[0].objetivo, 90000);
  assert.equal(bien.coincidencia, null);
});

test('agregar un enlace repetido devuelve el producto que ya existe', async () => {
  const r = await enviar({ tipo: 'agregar', datos: { url: 'https://tienda.ejemplo/p', nombre: 'Otra' } });
  assert.equal(r.ok, true);
  assert.equal(typeof r.id, 'string');
  assert.equal(r.duplicado, true);
});

test('canales: guardar sin devolver secretos, leer y probar con la configuración que llega', async () => {
  const guardado = await enviar({ tipo: 'canales-guardar', canales: { ntfy: { activo: true, servidor: 'https://ntfy.sh', tema: 'mis-precios' } } });
  assert.deepEqual(guardado, { ok: true });
  const leidos = await enviar({ tipo: 'canales' });
  assert.equal(leidos.canales.ntfy.activo, true);
  assert.equal(leidos.canales.ntfy.tema, 'mis-precios');
  llamadasFetch.length = 0;
  const prueba = await enviar({ tipo: 'canales-probar', canal: 'ntfy', canales: { ntfy: { activo: false, servidor: 'https://ntfy.sh', tema: 'mis-precios' } } });
  assert.equal(prueba.ok, true);
  assert.equal(llamadasFetch[0].url, 'https://ntfy.sh/');
});

test('canales-probar navegador muestra una notificación de prueba', async () => {
  notificaciones.length = 0;
  const r = await enviar({ tipo: 'canales-probar', canal: 'navegador', canales: {} });
  assert.equal(r.ok, true);
  assert.equal(notificaciones.length, 1);
  assert.equal(notificaciones[0].opciones.title, 'Price Signal: prueba');
});

test('tasas: descarga, guarda en caché y reutiliza la caché', async () => {
  const primera = await enviar({ tipo: 'tasas' });
  assert.equal(primera.ok, true);
  assert.equal(primera.valores.MXN, 17.5);
  llamadasFetch.length = 0;
  const segunda = await enviar({ tipo: 'tasas' });
  assert.equal(segunda.desactualizadas, false);
  assert.equal(llamadasFetch.length, 0, 'la caché de 24 h evita otra descarga');
});

test('importar agrega productos saneados y omite los que ya existen', async () => {
  const r = await enviar({ tipo: 'importar', productos: [
    { nombre: 'Audífonos', moneda: 'MXN', objetivo: 99900, tiendas: [{ url: 'https://tienda.ejemplo/a', anclajes: [] }, { url: 'https://tienda.ejemplo/p', anclajes: [] }] },
    { nombre: 'Sin enlace seguro', tiendas: [{ url: 'http://no.ejemplo' }] },
  ] });
  assert.equal(r.ok, true);
  assert.equal(r.importados, 1);
  assert.equal(r.omitidos, 1);
  const nuevo = (await enviar({ tipo: 'listar' })).productos.find((p) => p.nombre === 'Audífonos');
  assert.equal(nuevo.tiendas.length, 1, 'la tienda que ya existía no se repite');
});

test('editar cambia el nombre y convierte el objetivo a unidad mínima', async () => {
  const id = (await enviar({ tipo: 'listar' })).productos.find((p) => p.nombre === 'Cafetera').id;
  const r = await enviar({ tipo: 'editar', id, cambios: { nombre: 'Cafetera nueva', objetivo: 500 } });
  assert.equal(r.ok, true);
  assert.equal(r.producto.nombre, 'Cafetera nueva');
  assert.equal(r.producto.objetivo, 50000);
});

test('metricas, csv y orden funcionan sobre un producto', async () => {
  const lista = (await enviar({ tipo: 'listar' })).productos;
  const p = lista.find((x) => x.nombre === 'Cafetera nueva');
  const metricas = await enviar({ tipo: 'metricas', id: p.id });
  assert.equal(metricas.ok, true);
  assert.equal(metricas.moneda, 'MXN');
  const csv = await enviar({ tipo: 'csv', id: p.id, tiendaId: p.tiendas[0].id });
  assert.equal(csv.ok, true);
  assert.equal(csv.csv.split('\n')[0], 'fecha,precio');
  assert.equal((await enviar({ tipo: 'ordenar', ids: lista.map((x) => x.id).reverse() })).ok, true);
});

test('pagina-vista sin pestaña no lee nada', async () => {
  const r = await enviar({ tipo: 'pagina-vista' }, {});
  assert.equal(r.leida, false);
});

// Entrada cruda que manda el detector (detector.js): JSON-LD de un producto y su texto visible.
function entradaDeProducto(nombre, sku, precioTexto, texto) {
  return {
    jsonld: [JSON.stringify({ '@type': 'Product', name: nombre, sku, offers: { price: precioTexto, priceCurrency: 'MXN' } })],
    microdatos: null,
    opengraph: null,
    texto,
  };
}

test('detectado sin coincidencia no crea sugerencia', async () => {
  const entrada = entradaDeProducto('Plancha de vapor', 'PL-9', '500.00', 'Plancha de vapor $500.00 MXN');
  const r = await enviar({ tipo: 'detectado', url: 'https://otra.ejemplo/zz', titulo: 'Plancha', entrada });
  assert.equal(r.ok, true);
  assert.equal(r.sugerida, false);
});

test('detectado sin datos de producto válidos responde sin error', async () => {
  const sinProducto = await enviar({ tipo: 'detectado', url: 'https://otra.ejemplo/zz', titulo: 'x', entrada: null });
  assert.equal(sinProducto.ok, false);
  const sinVisible = await enviar({
    tipo: 'detectado', url: 'https://otra.ejemplo/zz', titulo: 'x',
    entrada: entradaDeProducto('Plancha', 'PL-9', '500.00', 'texto sin el precio'),
  });
  assert.equal(sinVisible.ok, false, 'un precio que no se ve en la página no se detecta');
});

test('detector: JSON-LD validado se interpreta sin DOM', () => {
  const entrada = EST.sanearEntrada(entradaDeProducto('Audífonos', 'AX-1', '4699.00', 'Audífonos AX-1 $4,699.00 MXN'));
  assert.deepEqual(EST.productoDeEntrada(entrada), {
    precio: { minor: 469900, moneda: 'MXN', decimales: 2 },
    nombre: 'Audífonos',
    identificador: 'AX-1',
  });
});

test('detector: un precio que no aparece en el texto visible no cuenta', () => {
  const entrada = EST.sanearEntrada(entradaDeProducto('Audífonos', 'AX-1', '4699.00', 'Otro texto sin ese precio'));
  assert.equal(EST.productoDeEntrada(entrada), null);
});

test('detector: OpenGraph no basta para detectar un producto', () => {
  const entrada = {
    jsonld: [], microdatos: null,
    opengraph: { precio: '500', moneda: 'MXN', titulo: 'Plancha', imagen: '' },
    texto: 'Plancha 500 MXN',
  };
  assert.equal(EST.productoDeEntrada(entrada), null);
});

test('detector: microdatos sin stock se detectan con el centinela de sin stock', () => {
  const entrada = {
    jsonld: [],
    microdatos: { texto: '1299', moneda: 'MXN', disponibilidad: 'https://schema.org/OutOfStock' },
    opengraph: null,
    texto: 'Cafetera 1299 MXN agotado',
  };
  const hallazgo = EST.productoDeEntrada(EST.sanearEntrada(entrada));
  assert.equal(hallazgo.precio.minor, H.CENTINELA_SIN_STOCK);
});

test('sanearEntrada descarta formas inesperadas y recorta los campos', () => {
  assert.equal(EST.sanearEntrada(null), null);
  assert.equal(EST.sanearEntrada('texto'), null);
  assert.deepEqual(EST.sanearEntrada({ jsonld: 'no es lista' }).jsonld, []);
  assert.equal(EST.sanearEntrada({ jsonld: Array.from({ length: 80 }, () => '{}') }).jsonld.length, 50);
  assert.equal(EST.sanearEntrada({ texto: 'x'.repeat(2_000_000) }).texto.length, 1_000_000);
});

// Casos que estaban en test_parser.mjs (parser.js, ya retirado). Ahora se prueban contra los módulos.
test('formatos de precio y textos que no son precio (antes en test_parser.mjs)', () => {
  assert.equal(M.parseMoneda('1 299 MXN').minor, 129900);
  assert.equal(M.parseMoneda('4 699,50', 'MXN').minor, 469950);
  assert.equal(M.parseMoneda('1,299.50', 'MXN').minor, 129950);
  assert.deepEqual(M.parseMoneda('MX$4,699').moneda, 'MXN');
  assert.equal(M.parseMoneda('1.000.000', 'MXN').minor, 100000000);
  assert.equal(M.parseMoneda('Precio: $1,299.00 MXN').minor, 129900);
  assert.equal(M.parseMoneda('\n  $ 849\n  IVA incluido 16%', 'MXN').minor, 84900);
  assert.equal(M.parseMoneda(4699, 'MXN').minor, 469900);
  assert.equal(HEU.precioDeTextoLibre('12x $399'), null);
  assert.equal(HEU.precioDeTextoLibre('Ahorras $500'), null);
  assert.equal(HEU.precioDeTextoLibre('Envío gratis'), null);
  assert.equal(HEU.precioDeTextoLibre('gratis'), null);
  assert.equal(EST.disponibilidadDe('https://schema.org/OutOfStock'), false);
  assert.equal(EST.disponibilidadDe('https://schema.org/InStock'), true);
});

test('mensaje desconocido responde sin error', async () => {
  const r = await enviar({ tipo: 'no-existe' });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /desconocido/);
});

test('la alarma de latido no falla sin productos vencidos', async () => {
  oyentes.alarma({ name: 'latido' });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(true);
});

test('eliminar quita el producto', async () => {
  const id = (await enviar({ tipo: 'listar' })).productos.find((p) => p.nombre === 'Audífonos').id;
  assert.equal((await enviar({ tipo: 'eliminar', id })).ok, true);
  assert.equal((await enviar({ tipo: 'listar' })).productos.some((p) => p.id === id), false);
});

// ============================================================
// 3. Coherencia entre piezas (lectura de archivos)
// ============================================================

function archivosEn(carpeta, extension) {
  const base = ruta(carpeta);
  return readdirSync(base)
    .filter((nombre) => nombre.endsWith(extension) && statSync(path.join(base, nombre)).isFile())
    .map((nombre) => `${carpeta}${nombre}`);
}

const PAGINAS_INTERFAZ = ['interfaz/popup.html', 'interfaz/ajustes.html'];
const SCRIPTS_INTERFAZ = ['interfaz/popup.js', 'interfaz/ajustes.js'];
const CONTENT_SCRIPT = 'interfaz/punto-y-clic.js';
const MODULOS_ES = [
  ...archivosEn('datos/', '.js'),
  ...archivosEn('extraccion/', '.js'),
  ...archivosEn('background/', '.js'),
  ...SCRIPTS_INTERFAZ,
];

test('los cuatro idiomas tienen las mismas claves y los mismos placeholders', () => {
  const idiomas = ['es', 'en', 'pt', 'fr'];
  const cargar = (idioma) => JSON.parse(leer(`_locales/${idioma}/messages.json`));
  const referencia = cargar('es');
  const placeholders = (texto) => [...String(texto).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const idioma of idiomas.slice(1)) {
    const datos = cargar(idioma);
    assert.deepEqual(Object.keys(datos).sort(), Object.keys(referencia).sort(), `claves de ${idioma}`);
    for (const clave of Object.keys(referencia)) {
      assert.equal(placeholders(datos[clave].message), placeholders(referencia[clave].message), `placeholders de ${clave} en ${idioma}`);
    }
  }
  // filtro_limpio está vacía a propósito (no se usa); cualquier otra clave debe tener texto.
  for (const [clave, valor] of Object.entries(referencia)) {
    if (clave === 'filtro_limpio') continue;
    assert.ok(String(valor.message).trim().length > 0, `texto vacío en ${clave}`);
  }
});

test('las claves de texto que usan las páginas y el content script existen en el idioma base', () => {
  const es = JSON.parse(leer('_locales/es/messages.json'));
  const fuentes = [...PAGINAS_INTERFAZ, ...SCRIPTS_INTERFAZ, CONTENT_SCRIPT];
  const usadas = new Set();
  for (const archivo of fuentes) {
    const contenido = leer(archivo);
    for (const m of contenido.matchAll(/data-(?:i18n|i18n-ph|i18n-aria|texto)="([\w]+)"/g)) usadas.add(m[1]);
    for (const m of contenido.matchAll(/\b(?:T|texto)\(\s*'([\w]+)'/g)) usadas.add(m[1]);
    for (const m of contenido.matchAll(/'((?:int|rearme|rango|est)_[a-z0-9_]+)'/g)) usadas.add(m[1]);
  }
  // Claves construidas en tiempo de ejecución: estados de tienda (est_*).
  for (const estado of ['ok', 'sin_verificar', 'por_verificar', 'bloqueado', 'sin_precio', 'sin_permiso', 'sin_coincidencia', 'moneda_distinta', 'error', 'pendiente']) {
    usadas.add(`est_${estado}`);
  }
  const faltan = [...usadas].filter((clave) => !(clave in es));
  assert.deepEqual(faltan, [], 'claves usadas que no existen en _locales/es');
});

test('los mensajes que envían las páginas y el content script existen en el service worker', () => {
  const sw = leer('background/service-worker.js');
  const atendidos = new Set([...sw.matchAll(/case '([\w-]+)':/g)].map((m) => m[1]));
  const enviados = new Set();
  for (const archivo of [...SCRIPTS_INTERFAZ, CONTENT_SCRIPT]) {
    for (const m of leer(archivo).matchAll(/tipo:\s*'([\w-]+)'/g)) enviados.add(m[1]);
  }
  assert.ok(enviados.size >= 20, `se esperaban muchos mensajes, hay ${enviados.size}`);
  assert.deepEqual([...enviados].filter((tipo) => !atendidos.has(tipo)), [], 'mensajes sin atender en el service worker');
});

test('las claves de ajustes que envía la página existen en AJUSTES_DEFECTO', () => {
  const contenido = leer('interfaz/ajustes.js');
  const bloque = contenido.match(/cambios:\s*\{([\s\S]*?)\n\s{4}\}/);
  assert.ok(bloque, 'no se encontró el objeto de cambios de guardarReglas');
  const claves = [...bloque[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
  assert.ok(claves.length >= 7);
  assert.deepEqual(claves.filter((c) => !(c in A.AJUSTES_DEFECTO)), []);
});

test('los campos de cada canal en ajustes.html coinciden con canalesDefecto()', () => {
  const html = leer('interfaz/ajustes.html');
  const porCanal = {};
  const partes = html.split(/<div class="canal" data-canal="/).slice(1);
  for (const parte of partes) {
    const canal = parte.match(/^(\w+)"/)[1];
    const fin = parte.indexOf('<div class="acciones-seccion">');
    const segmento = fin > 0 ? parte.slice(0, fin) : parte;
    porCanal[canal] = [...segmento.matchAll(/data-campo="(\w+)"/g)].map((m) => m[1]).sort();
  }
  const defecto = ALERTAS.canalesDefecto();
  assert.deepEqual(Object.keys(porCanal).sort(), Object.keys(defecto).sort(), 'canales de la página');
  for (const canal of Object.keys(defecto)) {
    assert.deepEqual(porCanal[canal], Object.keys(defecto[canal]).sort(), `campos de ${canal}`);
  }
});

test('los imports de los módulos ES resuelven y piden nombres que el módulo exporta', () => {
  const exportados = (archivo) => {
    const nombres = new Set();
    for (const m of leer(archivo).matchAll(/export\s+(?:async\s+)?(?:const|let|function|class)\s+(\w+)/g)) nombres.add(m[1]);
    return nombres;
  };
  const errores = [];
  for (const archivo of MODULOS_ES) {
    const contenido = leer(archivo);
    const carpeta = path.posix.dirname(archivo);
    for (const m of contenido.matchAll(/import\s+(?:\{([^}]*)\}|\*\s+as\s+\w+)\s+from\s+'([^']+)';/g)) {
      const destino = path.posix.normalize(path.posix.join(carpeta, m[2]));
      if (!existsSync(ruta(destino))) {
        errores.push(`${archivo}: no existe ${destino}`);
        continue;
      }
      if (!m[1]) continue;
      const disponibles = exportados(destino);
      for (const nombre of m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        if (!disponibles.has(nombre)) errores.push(`${archivo}: ${destino} no exporta ${nombre}`);
      }
    }
  }
  assert.deepEqual(errores, []);
});

test('el content script es un script clásico: sin import ni export', () => {
  const contenido = leer(CONTENT_SCRIPT);
  assert.equal(/^\s*(import|export)\s/m.test(contenido), false);
  assert.match(contenido, /__psSelector/);
});

test('las páginas cargan scripts y hojas de estilo que existen', () => {
  for (const pagina of PAGINAS_INTERFAZ) {
    const html = leer(pagina);
    const carpeta = path.posix.dirname(pagina);
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const destino = m[1];
      if (/^(https?:|data:|#)/.test(destino)) continue;
      assert.ok(existsSync(ruta(path.posix.normalize(path.posix.join(carpeta, destino)))), `${pagina} carga ${destino}, que no existe`);
    }
  }
});

test('el manifest apunta a archivos que existen', () => {
  const manifest = JSON.parse(leer('manifest.json'));
  const referencias = [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
    manifest.icons?.['128'],
    ...(manifest.content_scripts ?? []).flatMap((cs) => cs.js ?? []),
  ].filter(Boolean);
  for (const referencia of referencias) {
    assert.ok(existsSync(ruta(referencia)), `el manifest apunta a ${referencia}, que no existe`);
  }
});

test('el manifest usa la interfaz nueva y el service worker inyecta el selector nuevo', () => {
  const manifest = JSON.parse(leer('manifest.json'));
  assert.equal(manifest.background.service_worker, 'background/service-worker.js');
  assert.equal(manifest.action.default_popup, 'interfaz/popup.html');
  assert.equal(manifest.options_ui.page, 'interfaz/ajustes.html');
  const sw = leer('background/service-worker.js');
  const inyecciones = [...sw.matchAll(/files:\s*\['([^']+)'\]/g)].map((m) => m[1]);
  assert.equal(inyecciones.length, 1, 'el selector se inyecta en un solo sitio: inyectarSelector');
  assert.ok(inyecciones.includes(CONTENT_SCRIPT), 'el selector inyectado debe ser el nuevo');
  assert.ok((sw.match(/inyectarSelector\(/g) ?? []).length >= 3, 'la captura y el menú contextual llaman a inyectarSelector');
  assert.equal(inyecciones.includes('content.js'), false, 'content.js es la versión anterior del selector');
});

test('la lectura de precios usa la cascada: el offscreen carga el módulo y el service worker no usa parser.js', () => {
  const html = leer('offscreen.html');
  assert.match(html, /<script type="module" src="offscreen\.js"><\/script>/);
  assert.equal(html.includes('parser.js'), false, 'el documento offscreen ya no carga parser.js');
  const offscreen = leer('offscreen.js');
  assert.match(offscreen, /import \{ extraerPrecio \} from '\.\/extraccion\/cascada\.js';/);
  assert.equal(offscreen.includes('PPParser'), false, 'offscreen.js debe usar la cascada, no PPParser');
  assert.ok(existsSync(ruta('extraccion/cascada.js')), 'falta extraccion/cascada.js');
  const sw = leer('background/service-worker.js');
  assert.equal(sw.includes("'parser.js'"), false, 'el service worker no debe inyectar parser.js para leer precios');
  assert.equal(sw.includes('PPParser'), false, 'el service worker no debe usar PPParser');
  assert.match(sw, /func: serializarPagina/, 'la lectura de pestaña debe copiar la página con serializarPagina');
});

test('las claves de almacenamiento que leen las páginas las escribe el service worker o los módulos de datos', () => {
  const escritores = leer('background/service-worker.js') + leer('datos/almacen.js');
  const lectores = leer('interfaz/popup.js') + leer('interfaz/ajustes.js');
  for (const clave of ['productos', 'tasas', 'canales', 'sugerencias', 'captura:']) {
    assert.ok(escritores.includes(clave), `ningún escritor usa "${clave}"`);
  }
  for (const clave of ['sugerencias', 'captura:']) {
    assert.ok(lectores.includes(clave), `la interfaz no lee "${clave}"`);
  }
  for (const archivo of SCRIPTS_INTERFAZ) {
    assert.match(leer(archivo), /storage\.local\.get\(\{\s*tema:/, `${archivo} lee el tema`);
  }
});

// ---------- Idioma de la interfaz (interfaz/textos.js y ajustes "idioma") ----------

const TEXTOS = await modulo('interfaz/textos.js');

// Entorno falso de chrome y fetch para leer _locales desde disco. Devuelve la función que restaura los originales.
function entornoIdioma(idiomaNavegador, archivosExtra = {}) {
  const anteriores = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  globalThis.chrome = {
    i18n: { getUILanguage: () => idiomaNavegador },
    runtime: { getURL: (relativa) => `chrome-extension://prueba/${relativa}` },
  };
  globalThis.fetch = async (url) => {
    const relativa = url.replace('chrome-extension://prueba/', '');
    if (relativa in archivosExtra) return { ok: true, json: async () => archivosExtra[relativa] };
    const archivo = ruta(relativa);
    return { ok: existsSync(archivo), json: async () => JSON.parse(readFileSync(archivo, 'utf8')) };
  };
  return () => {
    globalThis.chrome = anteriores.chrome;
    globalThis.fetch = anteriores.fetch;
  };
}

test('idioma: ajustes solo acepta "auto" o un idioma con textos, y las carpetas de _locales coinciden', () => {
  assert.equal(A.sanearAjustes({ idioma: 'fr' }).idioma, 'fr');
  assert.equal(A.sanearAjustes({ idioma: 'xx' }).idioma, 'auto');
  assert.equal(A.AJUSTES_DEFECTO.idioma, 'auto');
  assert.deepEqual([...A.PREFERENCIAS_IDIOMA], ['auto', ...TEXTOS.IDIOMAS]);
  assert.deepEqual([...TEXTOS.IDIOMAS].sort(), readdirSync(ruta('_locales')).sort());
});

test('idioma: "auto" sigue al navegador y, si no hay textos para él, usa el español', async () => {
  const restaurar = entornoIdioma('fr-FR');
  try {
    assert.equal(TEXTOS.idiomaEfectivo('auto'), 'fr');
    assert.equal(TEXTOS.idiomaEfectivo('en'), 'en');
    assert.equal(TEXTOS.idiomaDeNavegador(), 'fr');
  } finally {
    restaurar();
  }
  const restaurarOtro = entornoIdioma('de-DE');
  try {
    assert.equal(TEXTOS.idiomaEfectivo('auto'), 'es');
  } finally {
    restaurarOtro();
  }
});

test('idioma: textos del idioma elegido, con respaldo en español por clave y sustitución de variables', async () => {
  const restaurar = entornoIdioma('es-ES', {
    '_locales/en/messages.json': { aj_idioma_auto: { message: 'Same as browser' } },
  });
  try {
    const { idioma, mensajes } = await TEXTOS.cargarMensajes('en');
    assert.equal(idioma, 'en');
    assert.equal(mensajes.aj_idioma_auto, 'Same as browser');
    assert.equal(mensajes.menuSeguir, 'Seguir precio / elemento', 'una clave que falta en inglés sale en español');
    const t = TEXTOS.crearT({ saludo: 'Hola {nombre}' });
    assert.equal(t('saludo', { nombre: 'Ana' }), 'Hola Ana');
    assert.equal(t('no_existe'), 'no_existe');
  } finally {
    restaurar();
  }
});

// ---------- IA opcional: configuración, petición y respeto de la clave ----------

const CLAVE_PRUEBA = 'sk-ant-api03-clave-de-prueba-123';

test('IA: apagada y sin clave por defecto; guarda la clave y la borra con cadena vacía', async () => {
  const area = areaFalsa();
  assert.deepEqual(await A.leerIa(area), { activa: false, clave: '' });
  const guardada = await A.guardarIa({ clave: CLAVE_PRUEBA, activa: true }, area);
  assert.deepEqual(guardada, { ok: true, configuracion: { activa: true, tieneClave: true } });
  assert.deepEqual(await A.leerIa(area), { activa: true, clave: CLAVE_PRUEBA });
  await A.guardarIa({ clave: '' }, area);
  assert.deepEqual(await A.leerIa(area), { activa: true, clave: '' });
});

test('IA: rechaza claves con formato inválido y no toca la clave guardada', async () => {
  const area = areaFalsa();
  await A.guardarIa({ clave: CLAVE_PRUEBA }, area);
  for (const mala of ['corta', 'con espacios en medio de la clave larga', 'x'.repeat(201)]) {
    const r = await A.guardarIa({ clave: mala }, area);
    assert.equal(r.ok, false);
    assert.equal((await A.leerIa(area)).clave, CLAVE_PRUEBA);
  }
});

test('IA: la clave vive en su propia entrada, fuera de los ajustes y del respaldo', async () => {
  const area = areaFalsa();
  await A.guardarIa({ clave: CLAVE_PRUEBA, activa: true }, area);
  assert.equal(A.CLAVE_IA, 'iaConfig');
  assert.equal(JSON.stringify(area.datos.ajustes ?? {}).includes(CLAVE_PRUEBA), false);
  const respaldo = JSON.stringify(X.crearRespaldo([{ id: 'p1', nombre: 'Producto', moneda: 'MXN', tiendas: [] }]));
  assert.equal(respaldo.includes(CLAVE_PRUEBA), false);
  assert.equal(respaldo.includes(A.CLAVE_IA), false);
});

// Documento mínimo con un texto de precio, suficiente para recolectarFragmentos.
function documentoConPrecio(texto) {
  const hijo = { nodeType: 3, textContent: texto, parentElement: null };
  const elemento = { nodeType: 1, tagName: 'SPAN', childNodes: [hijo], parentElement: null, getAttribute: () => null, ownerDocument: null };
  hijo.parentElement = elemento;
  return { querySelectorAll: (selector) => (selector === 'body *' ? [elemento] : []) };
}

test('consultarIa: envía la clave en la cabecera y usa solo el índice de la respuesta', async () => {
  const llamadas = [];
  const fetchImpl = async (url, init) => {
    llamadas.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '{"indice": 0}' }] }) };
  };
  const r = await IA.consultarIa({ clave: CLAVE_PRUEBA, documento: documentoConPrecio('$99'), fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.precio.minor, 9900);
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].init.headers['x-api-key'], CLAVE_PRUEBA);
});

test('consultarIa: sin clave válida o sin textos con precio no llama a la red', async () => {
  let llamado = false;
  const fetchImpl = async () => {
    llamado = true;
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const sinClave = await IA.consultarIa({ clave: 'corta', documento: documentoConPrecio('$99'), fetchImpl });
  assert.equal(sinClave.ok, false);
  assert.match(sinClave.motivo, /clave/);
  const sinPrecio = await IA.consultarIa({ clave: CLAVE_PRUEBA, documento: documentoConPrecio('Hola'), fetchImpl });
  assert.equal(sinPrecio.ok, false);
  assert.match(sinPrecio.motivo, /no hay textos/);
  assert.equal(llamado, false);
});

test('consultarIa: errores de la API y de la red se devuelven como motivo, sin lanzar', async () => {
  const documento = documentoConPrecio('$99');
  const http = await IA.consultarIa({ clave: CLAVE_PRUEBA, documento, fetchImpl: async () => ({ ok: false, status: 401 }) });
  assert.equal(http.ok, false);
  assert.match(http.motivo, /401/);
  const red = await IA.consultarIa({ clave: CLAVE_PRUEBA, documento, fetchImpl: async () => { throw new TypeError('sin red'); } });
  assert.equal(red.ok, false);
  assert.match(red.motivo, /no se pudo conectar/);
});

test('revisarProducto: la IA se pide solo cuando la lectura la solicita', async () => {
  const lista = [{ id: 'p1', nombre: 'C', moneda: 'MXN', tiendas: [tiendaNueva({ estado: 'pendiente' })] }];
  const opcionesRecibidas = [];
  const extra = {
    leerHtml: async (_html, _tienda, _moneda, opciones) => {
      opcionesRecibidas.push(opciones);
      return { ok: false, motivo: 'sin precio' };
    },
  };
  await REVISION.revisarProducto('p1', { tiendaId: 't1', usarIa: true }, depsFalsos(lista, extra).deps);
  await REVISION.revisarProducto('p1', { tiendaId: 't1' }, depsFalsos(lista, extra).deps);
  assert.equal(opcionesRecibidas[0].usarIa, true);
  assert.equal(opcionesRecibidas[1].usarIa, false);
});

test('ia: el mensaje de estado nunca devuelve la clave y el de guardar responde sin ella', async () => {
  const guardar = await enviar({ tipo: 'ia-guardar', cambios: { clave: CLAVE_PRUEBA, activa: true } });
  assert.deepEqual(guardar, { ok: true, activa: true, tieneClave: true });
  const estado = await enviar({ tipo: 'ia' });
  assert.equal(estado.ok, true);
  assert.equal(estado.activa, true);
  assert.equal(estado.tieneClave, true);
  assert.equal(JSON.stringify(estado).includes(CLAVE_PRUEBA), false);
  const mala = await enviar({ tipo: 'ia-guardar', cambios: { clave: 'corta' } });
  assert.equal(mala.ok, false);
  await enviar({ tipo: 'ia-guardar', cambios: { clave: '', activa: false } });
});

// ---------- datos/metricas.js (pestaña de métricas) ----------

const MET = await modulo('datos/metricas.js');
const AHORA_MET = Date.UTC(2026, 5, 1);
const minutoAtrasMet = (dias) => Math.floor((AHORA_MET - dias * 86400000) / 60000);
const tiendaSerie = (serie, extra = {}) => ({ host: 'tienda.ejemplo', url: 'https://tienda.ejemplo/p', estado: 'ok', serie, ...extra });

test('metricas: compara la última lectura con la última anterior a la ventana', () => {
  const tienda = tiendaSerie([[minutoAtrasMet(40), 1000], [minutoAtrasMet(10), 900], [minutoAtrasMet(0), 1080]]);
  const mov = MET.movimientoDeTienda(tienda, AHORA_MET, 30);
  assert.equal(mov.base, 1000);
  assert.equal(mov.actual, 1080);
  assert.ok(Math.abs(mov.porcentaje - 8) < 1e-9);
});

test('metricas: sin lectura anterior, la base es la primera dentro de la ventana; sin stock no cuenta', () => {
  const tienda = tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(3), -1], [minutoAtrasMet(0), 800]]);
  const mov = MET.movimientoDeTienda(tienda, AHORA_MET, 30);
  assert.equal(mov.base, 1000);
  assert.ok(Math.abs(mov.porcentaje + 20) < 1e-9);
  assert.equal(MET.movimientoDeTienda(tiendaSerie([[minutoAtrasMet(0), 1000]]), AHORA_MET, 30), null);
  assert.equal(MET.movimientoDeTienda(tiendaSerie([[minutoAtrasMet(5), -1], [minutoAtrasMet(0), -1]]), AHORA_MET, 30), null);
});

test('metricas: resumen cuenta estados, movimiento y ordena las bajadas (máximo 5)', () => {
  const productos = [
    { nombre: 'A', moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(0), 500]], { estado: 'ok' })] },
    { nombre: 'B', moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(0), 900]], { estado: 'error' })] },
    { nombre: 'C', moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(0), 1200]], { estado: 'ok' })] },
    { nombre: 'D', moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(0), 1000]], { estado: 'ok' })] },
    { nombre: 'E', moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(0), 700]], { estado: 'pendiente' })] },
    ...Array.from({ length: 4 }, (_, i) => ({ nombre: `F${i}`, moneda: 'MXN', tiendas: [tiendaSerie([[minutoAtrasMet(5), 1000], [minutoAtrasMet(0), 990 - i]])] })),
  ];
  const r = MET.resumenMetricas(productos, AHORA_MET, 30);
  assert.equal(r.productos, 9);
  assert.equal(r.tiendas, 9);
  assert.equal(r.movimiento.subio, 1);
  assert.equal(r.movimiento.igual, 1);
  assert.equal(r.movimiento.sinDatos, 1);
  assert.equal(r.movimiento.bajo, 6);
  assert.equal(r.bajas.length, 5);
  assert.equal(r.bajas[0].nombre, 'A');
  assert.ok(r.bajas.every((b, i, lista) => i === 0 || lista[i - 1].porcentaje <= b.porcentaje));
  assert.equal(r.estados.find((e) => e.estado === 'ok').cuenta, 7);
  assert.equal(r.estados[0].cuenta >= r.estados.at(-1).cuenta, true);
});
