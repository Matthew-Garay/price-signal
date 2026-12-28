// Price Signal · datos/exportar.js
// Genera los archivos que el usuario descarga (CSV del historial y respaldo JSON) y valida los respaldos que
// carga. Módulo ES puro: devuelve texto y objetos. Quien llama se encarga de descargarlos o de guardarlos.
//
// El respaldo guarda la configuración de cada producto y de sus tiendas (URL y anclajes), no el historial de
// precios. Al cargarlo, todo lo que viene del archivo se sanea y se acota a los límites de la extensión.

import { DECIMALES_POR_MONEDA, aTexto } from '../extraccion/moneda.js';
import { sanearAnclajes } from '../extraccion/selector.js';
import { LIMITES } from './almacen.js';
import { CENTINELA_SIN_STOCK } from './historial.js';

export const BOM_UTF8 = '\uFEFF';
export const FORMATO_RESPALDO = 'price-signal-respaldo';
export const VERSION_RESPALDO = 3;
export const MAX_BYTES_RESPALDO = 2_000_000;
const MAX_LARGO_URL = 2000;
const MAX_LARGO_IDENTIFICADOR = 64;

// Campo de CSV entre comillas, con las comillas internas duplicadas.
export function csvCampo(texto) {
  return `"${String(texto ?? '').replace(/"/g, '""')}"`;
}

function precioParaCsv(minor, moneda) {
  return minor === CENTINELA_SIN_STOCK ? 'sin stock' : aTexto(minor, moneda);
}

// CSV con todas las lecturas de todas las tiendas: producto, tienda, fecha ISO y precio.
// Nombre y tienda van entre comillas (pueden traer comas); fecha y precio no.
export function csvHistorial(productos) {
  const lineas = ['producto,tienda,fecha,precio'];
  for (const producto of productos) {
    for (const tienda of producto.tiendas ?? []) {
      for (const [tMin, minor] of tienda.serie ?? []) {
        const fecha = new Date(tMin * 60 * 1000).toISOString();
        lineas.push([csvCampo(producto.nombre), csvCampo(tienda.host), fecha, precioParaCsv(minor, producto.moneda)].join(','));
      }
    }
  }
  return lineas.join('\n');
}

// CSV de una sola tienda de un producto: fecha y precio.
export function csvTienda(producto, tienda) {
  const lineas = ['fecha,precio'];
  for (const [tMin, minor] of tienda.serie ?? []) {
    const fecha = new Date(tMin * 60 * 1000).toISOString();
    lineas.push(`${fecha},${precioParaCsv(minor, producto.moneda)}`);
  }
  return lineas.join('\n');
}

// Nombre de archivo sin acentos ni símbolos: "Cafetera Express 2000" -> "cafetera-express-2000".
export function nombreArchivo(texto) {
  const limpio = String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return limpio || 'producto';
}

// Fecha para el nombre del archivo: AAAA-MM-DD en UTC.
export function fechaParaArchivo(fecha = new Date()) {
  return fecha.toISOString().slice(0, 10);
}

// Objeto de respaldo listo para JSON.stringify. No incluye historial, tasas ni ajustes generales.
export function crearRespaldo(productos, creado = new Date()) {
  return {
    formato: FORMATO_RESPALDO,
    version: VERSION_RESPALDO,
    creado: creado.toISOString(),
    productos: productos.map((p) => ({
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
}

function esHttps(url) {
  if (typeof url !== 'string' || url.length > MAX_LARGO_URL) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function enteroPositivo(valor) {
  return Number.isInteger(valor) && valor > 0 ? valor : null;
}

function enteroNoNegativo(valor) {
  return Number.isInteger(valor) && valor >= 0 ? valor : 0;
}

function listaDeTextos(entrada) {
  if (!Array.isArray(entrada)) return [];
  const limpios = entrada.map((v) => String(v ?? '').trim().slice(0, LIMITES.ETIQUETA)).filter(Boolean);
  return [...new Set(limpios)].slice(0, LIMITES.ETIQUETAS);
}

function monedaValida(moneda) {
  return typeof moneda === 'string' && DECIMALES_POR_MONEDA[moneda] !== undefined ? moneda : null;
}

// Un producto del respaldo, saneado. Devuelve null si no tiene ninguna tienda con una dirección https válida.
function productoSaneado(dato) {
  if (!dato || typeof dato !== 'object') return null;
  const urlsUnicas = [...new Set((Array.isArray(dato.tiendas) ? dato.tiendas : [])
    .map((t) => t?.url)
    .filter(esHttps))];
  const tiendas = urlsUnicas
    .slice(0, LIMITES.TIENDAS)
    .map((url) => {
      const original = dato.tiendas.find((t) => t?.url === url);
      return { url, anclajes: sanearAnclajes(original.anclajes) };
    });
  if (tiendas.length === 0) return null;
  return {
    nombre: String(dato.nombre ?? '').trim().slice(0, LIMITES.TEXTO_NOMBRE),
    imagen: esHttps(dato.imagen) ? dato.imagen : '',
    moneda: monedaValida(dato.moneda),
    objetivo: enteroPositivo(dato.objetivo),
    envio: enteroNoNegativo(dato.envio),
    impuestos: enteroNoNegativo(dato.impuestos),
    tags: listaDeTextos(dato.tags),
    kwOblig: listaDeTextos(dato.kwOblig),
    kwExcl: listaDeTextos(dato.kwExcl),
    identificador: String(dato.identificador ?? '').slice(0, MAX_LARGO_IDENTIFICADOR),
    tiendas,
  };
}

// Lee el texto de un respaldo. Devuelve { ok: true, productos, omitidos } con los productos ya saneados, o
// { ok: false, motivo } si el archivo es demasiado grande, no es JSON o no es un respaldo de Price Signal.
// omitidos cuenta los productos que no se pudieron usar o que pasarían el límite de productos.
export function validarRespaldo(texto) {
  if (typeof texto !== 'string') return { ok: false, motivo: 'El archivo no es texto.' };
  if (new TextEncoder().encode(texto).length > MAX_BYTES_RESPALDO) return { ok: false, motivo: 'El archivo es demasiado grande.' };
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return { ok: false, motivo: 'El archivo no es JSON válido.' };
  }
  if (datos?.formato !== FORMATO_RESPALDO || !Array.isArray(datos.productos)) {
    return { ok: false, motivo: 'El archivo no es un respaldo de Price Signal.' };
  }
  if (!Number.isInteger(datos.version) || datos.version > VERSION_RESPALDO) {
    return { ok: false, motivo: 'El respaldo es de una versión más nueva.' };
  }
  return { ok: true, ...sanearListaProductos(datos.productos) };
}

// Productos de un respaldo ya leído, saneados y acotados a LIMITES.PRODUCTOS. omitidos cuenta los que no sirven.
export function sanearListaProductos(lista) {
  if (!Array.isArray(lista)) return { productos: [], omitidos: 0 };
  const productos = [];
  let omitidos = 0;
  for (const dato of lista) {
    const producto = productoSaneado(dato);
    if (!producto || productos.length >= LIMITES.PRODUCTOS) {
      omitidos += 1;
      continue;
    }
    productos.push(producto);
  }
  return { productos, omitidos };
}
