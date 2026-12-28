// Price Signal · extraccion/estructurados.js
// Precios desde datos estructurados de la página: JSON-LD (Schema.org Product / Offer), microdatos y OpenGraph.
// Son las fuentes más confiables, porque la tienda los declara para ese fin.
//
// Cada resultado es { precio, nivel, disponible, validado, datos }:
//   - precio: { minor, moneda, decimales }. Si la tienda dice que no hay stock, minor es -1 (CENTINELA_SIN_STOCK).
//   - validado: el valor real aparece en el texto visible de la página.
//   - datos: { nombre, imagen, identificador } cuando la fuente los trae.

import { parseMoneda } from './moneda.js';
import { textoVigente, validarContraVisible, precioDeTextoLibre } from './heuristica.js';
import { CENTINELA_SIN_STOCK } from '../datos/historial.js';

const MAX_NODOS_JSON = 2000;
const MAX_PROFUNDIDAD_JSON = 12;
const MAX_LARGO_NOMBRE = 200;
const MAX_LARGO_IDENTIFICADOR = 64;

const SIN_DATOS = Object.freeze({ nombre: '', imagen: '', identificador: '' });

// Disponibilidad de schema.org o de texto libre: true con stock, false agotado, null si no se sabe.
export function disponibilidadDe(texto) {
  const valor = String(texto ?? '');
  if (/OutOfStock|SoldOut|Discontinued/i.test(valor)) return false;
  if (/InStock|LimitedAvailability|PreOrder|PreSale|BackOrder|OnlineOnly|InStoreOnly/i.test(valor)) return true;
  return null;
}

// Convierte los textos de los <script type="application/ld+json"> en objetos. Un bloque que no es JSON se ignora.
export function parsearJsonLd(textos) {
  const objetos = [];
  for (const texto of textos) {
    try {
      objetos.push(JSON.parse(texto));
    } catch {
      // Bloque mal formado: se ignora y se sigue con los demás.
    }
  }
  return objetos;
}

// Busca los nodos de tipo Product dentro de los objetos JSON-LD, incluso anidados (@graph, listas, etc.).
export function nodosProducto(objetos) {
  const productos = [];
  let visitados = 0;
  const visitar = (nodo, profundidad) => {
    if (!nodo || typeof nodo !== 'object' || profundidad > MAX_PROFUNDIDAD_JSON || visitados++ > MAX_NODOS_JSON) return;
    if (Array.isArray(nodo)) {
      nodo.forEach((hijo) => visitar(hijo, profundidad + 1));
      return;
    }
    const tipos = [].concat(nodo['@type'] ?? []);
    if (tipos.some((t) => typeof t === 'string' && /(^|\/)Product$/i.test(t))) productos.push(nodo);
    for (const [clave, valor] of Object.entries(nodo)) {
      if (valor && typeof valor === 'object' && clave !== '@type') visitar(valor, profundidad + 1);
    }
  };
  objetos.forEach((objeto) => visitar(objeto, 0));
  return productos;
}

// Ofertas de un producto, incluidas las de un AggregateOffer.
export function ofertasDe(producto) {
  const ofertas = [];
  for (const oferta of [].concat(producto.offers ?? [])) {
    if (!oferta || typeof oferta !== 'object') continue;
    if (Array.isArray(oferta.offers)) {
      oferta.offers.forEach((o) => o && typeof o === 'object' && ofertas.push(o));
    }
    ofertas.push(oferta);
  }
  return ofertas;
}

// Precio de una oferta. Un rango ("$100 - $200") no es un precio exacto: solo se leen price o
// priceSpecification.price. lowPrice no se usa, porque en un AggregateOffer es el inicio de un rango de variantes.
export function precioDeOferta(oferta) {
  const especificacion = [].concat(oferta.priceSpecification ?? [])[0] ?? {};
  const bruto = oferta.price ?? especificacion.price;
  if (bruto === undefined || bruto === null || bruto === '') return null;
  const moneda = oferta.priceCurrency ?? especificacion.priceCurrency ?? null;
  const monedaNormal = moneda ? String(moneda).trim().toUpperCase() : null;
  const monto = typeof bruto === 'number'
    ? parseMoneda(bruto, monedaNormal)
    : precioDeTextoLibre(String(bruto), monedaNormal);
  return monto ? { ...monto, moneda: monedaNormal || monto.moneda } : null;
}

export function datosDeProducto(producto) {
  const imagen = [].concat(producto.image ?? [])[0];
  const identificador = [producto.gtin13, producto.gtin12, producto.gtin8, producto.gtin, producto.upc, producto.ean, producto.mpn, producto.sku]
    .find((v) => typeof v === 'string' || typeof v === 'number');
  return {
    nombre: String(producto.name ?? '').slice(0, MAX_LARGO_NOMBRE),
    imagen: typeof imagen === 'string' ? imagen : String(imagen?.url ?? ''),
    identificador: identificador === undefined ? '' : String(identificador).slice(0, MAX_LARGO_IDENTIFICADOR),
  };
}

// Primer precio de JSON-LD. La validación se hace con el precio real, antes de aplicar el centinela de sin stock.
export function extraerJsonLd(documento) {
  const textos = [...documento.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent);
  for (const producto of nodosProducto(parsearJsonLd(textos))) {
    for (const oferta of ofertasDe(producto)) {
      const precio = precioDeOferta(oferta);
      if (!precio) continue;
      const disponible = disponibilidadDe(oferta.availability ?? producto.availability);
      const validado = validarContraVisible(precio, documento);
      return {
        precio: disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio,
        nivel: 'json-ld',
        disponible,
        validado,
        datos: datosDeProducto(producto),
      };
    }
  }
  return null;
}

// Microdatos (itemprop="price"). Si el texto parece cuota, no se usa.
export function extraerMicrodatos(documento) {
  const nodo = documento.querySelector('[itemprop="price"]');
  if (!nodo) return null;
  const monedaNodo = documento.querySelector('[itemprop="priceCurrency"]');
  const moneda = (monedaNodo?.getAttribute('content') || monedaNodo?.textContent || '').trim().toUpperCase() || null;
  const precio = precioDeTextoLibre(nodo.getAttribute('content') ?? textoVigente(nodo), moneda);
  if (!precio) return null;
  const nodoDisponibilidad = documento.querySelector('[itemprop="availability"]');
  const disponible = disponibilidadDe(nodoDisponibilidad?.getAttribute('href') || nodoDisponibilidad?.getAttribute('content') || '');
  return {
    precio: disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio,
    nivel: 'microdatos',
    disponible,
    validado: validarContraVisible(precio, documento),
    datos: { ...SIN_DATOS },
  };
}

// OpenGraph y metadatos de producto (product:price:amount).
export function extraerOpenGraph(documento) {
  const meta = (nombre) => documento.querySelector(`meta[property="${nombre}"], meta[name="${nombre}"]`)?.getAttribute('content') ?? '';
  const bruto = meta('product:price:amount') || meta('og:price:amount');
  if (!bruto) return null;
  const moneda = (meta('product:price:currency') || meta('og:price:currency')).trim().toUpperCase() || null;
  const precio = precioDeTextoLibre(bruto, moneda);
  if (!precio) return null;
  return {
    precio,
    nivel: 'opengraph',
    disponible: null,
    validado: validarContraVisible(precio, documento),
    datos: {
      nombre: meta('og:title').slice(0, MAX_LARGO_NOMBRE),
      imagen: meta('og:image'),
      identificador: '',
    },
  };
}

// Todas las fuentes estructuradas que encuentren un precio, en orden de confianza.
export function extraerEstructurados(documento) {
  return [extraerJsonLd, extraerMicrodatos, extraerOpenGraph]
    .map((leer) => leer(documento))
    .filter(Boolean);
}
