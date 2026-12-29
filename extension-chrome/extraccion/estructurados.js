// Price Signal · extraccion/estructurados.js
// Precios desde datos estructurados de la página: JSON-LD (Schema.org Product / Offer), microdatos y OpenGraph.
// Son las fuentes más confiables, porque la tienda los declara para ese fin.
//
// El trabajo se divide en dos pasos:
//   1. recolectarEntrada(documento) lee del DOM lo que la página declara (entrada cruda). Solo lo usa la cascada
//      y el documento vivo, porque necesita elementos.
//   2. estructuradosDesdeEntrada(entrada) interpreta esa entrada sin DOM. La usan la cascada (sobre la entrada
//      recolectada) y el service worker (sobre la entrada que manda el detector de páginas).
//
// Cada resultado es { precio, nivel, disponible, validado, datos }:
//   - precio: { minor, moneda, decimales }. Si la tienda dice que no hay stock, minor es -1 (CENTINELA_SIN_STOCK).
//   - validado: el valor real aparece en el texto visible de la página.
//   - datos: { nombre, imagen, identificador } cuando la fuente los trae.

import { parseMoneda } from './moneda.js';
import {
  textoVigente, textoVisible, validarContraTexto, precioDeTextoLibre, elegirCandidato,
} from './heuristica.js';
import { CENTINELA_SIN_STOCK } from '../datos/historial.js';

const MAX_NODOS_JSON = 2000;
const MAX_PROFUNDIDAD_JSON = 12;
const MAX_LARGO_NOMBRE = 200;
const MAX_LARGO_IDENTIFICADOR = 64;
const MAX_TEXTOS_JSONLD = 50;
const MAX_LARGO_JSONLD = 500_000;
const MAX_LARGO_TEXTO = 1_000_000;
const MAX_LARGO_CAMPO = 500;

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
function jsonLdDesde(textos, texto) {
  for (const producto of nodosProducto(parsearJsonLd(textos))) {
    for (const oferta of ofertasDe(producto)) {
      const precio = precioDeOferta(oferta);
      if (!precio) continue;
      const disponible = disponibilidadDe(oferta.availability ?? producto.availability);
      return {
        precio: disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio,
        nivel: 'json-ld',
        disponible,
        validado: validarContraTexto(precio, texto),
        datos: datosDeProducto(producto),
      };
    }
  }
  return null;
}

// Microdatos (itemprop="price"). Si el texto parece cuota, no se usa.
function microdatosDesde(microdatos, texto) {
  if (!microdatos) return null;
  const moneda = String(microdatos.moneda ?? '').trim().toUpperCase() || null;
  const precio = precioDeTextoLibre(microdatos.texto, moneda);
  if (!precio) return null;
  const disponible = disponibilidadDe(microdatos.disponibilidad);
  return {
    precio: disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio,
    nivel: 'microdatos',
    disponible,
    validado: validarContraTexto(precio, texto),
    datos: { ...SIN_DATOS },
  };
}

// OpenGraph y metadatos de producto (product:price:amount).
function openGraphDesde(opengraph, texto) {
  if (!opengraph?.precio) return null;
  const moneda = String(opengraph.moneda ?? '').trim().toUpperCase() || null;
  const precio = precioDeTextoLibre(opengraph.precio, moneda);
  if (!precio) return null;
  return {
    precio,
    nivel: 'opengraph',
    disponible: null,
    validado: validarContraTexto(precio, texto),
    datos: {
      nombre: String(opengraph.titulo ?? '').slice(0, MAX_LARGO_NOMBRE),
      imagen: String(opengraph.imagen ?? ''),
      identificador: '',
    },
  };
}

// Lee del documento lo que la página declara. No interpreta precios: eso lo hace estructuradosDesdeEntrada.
// Entrada: { jsonld: string[], microdatos: {texto, moneda, disponibilidad} | null, opengraph: {precio, moneda, titulo, imagen},
//            texto: string }. texto es el texto visible de la página, para validar el precio.
export function recolectarEntrada(documento) {
  const jsonld = [...documento.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '');
  let microdatos = null;
  const nodo = documento.querySelector('[itemprop="price"]');
  if (nodo) {
    const monedaNodo = documento.querySelector('[itemprop="priceCurrency"]');
    const nodoDisponibilidad = documento.querySelector('[itemprop="availability"]');
    microdatos = {
      texto: nodo.getAttribute('content') ?? textoVigente(nodo),
      moneda: monedaNodo?.getAttribute('content') || monedaNodo?.textContent || '',
      disponibilidad: nodoDisponibilidad?.getAttribute('href') || nodoDisponibilidad?.getAttribute('content') || '',
    };
  }
  const meta = (nombre) => documento.querySelector(`meta[property="${nombre}"], meta[name="${nombre}"]`)?.getAttribute('content') ?? '';
  return {
    jsonld,
    microdatos,
    opengraph: {
      precio: meta('product:price:amount') || meta('og:price:amount'),
      moneda: meta('product:price:currency') || meta('og:price:currency'),
      titulo: meta('og:title'),
      imagen: meta('og:image'),
    },
    texto: textoVisible(documento),
  };
}

// Todas las fuentes estructuradas que encuentren un precio, en orden de confianza. Sin DOM.
export function estructuradosDesdeEntrada(entrada) {
  const texto = String(entrada?.texto ?? '');
  return [
    jsonLdDesde(Array.isArray(entrada?.jsonld) ? entrada.jsonld : [], texto),
    microdatosDesde(entrada?.microdatos ?? null, texto),
    openGraphDesde(entrada?.opengraph ?? null, texto),
  ].filter(Boolean);
}

// Todas las fuentes estructuradas del documento vivo u offscreen. Es lo que usa la cascada.
export function extraerEstructurados(documento) {
  return estructuradosDesdeEntrada(recolectarEntrada(documento));
}

// Limpia una entrada que llega de otro contexto (el detector de páginas) antes de interpretarla.
// Devuelve null si no tiene la forma esperada. Los campos se recortan a tamaños razonables.
export function sanearEntrada(entrada) {
  if (!entrada || typeof entrada !== 'object') return null;
  const cadena = (valor, maximo) => (typeof valor === 'string' ? valor.slice(0, maximo) : '');
  const jsonld = Array.isArray(entrada.jsonld)
    ? entrada.jsonld.slice(0, MAX_TEXTOS_JSONLD).map((t) => cadena(t, MAX_LARGO_JSONLD))
    : [];
  const microdatos = entrada.microdatos && typeof entrada.microdatos === 'object'
    ? {
      texto: cadena(entrada.microdatos.texto, MAX_LARGO_CAMPO),
      moneda: cadena(entrada.microdatos.moneda, 16),
      disponibilidad: cadena(entrada.microdatos.disponibilidad, MAX_LARGO_CAMPO),
    }
    : null;
  return {
    jsonld,
    microdatos,
    opengraph: null,
    texto: cadena(entrada.texto, MAX_LARGO_TEXTO),
  };
}

// Producto que una página declara y que se ve en su texto: JSON-LD o microdatos validados. OpenGraph no cuenta,
// porque no siempre describe un producto. Devuelve { precio, nombre, identificador } o null.
export function productoDeEntrada(entrada) {
  const candidato = elegirCandidato(estructuradosDesdeEntrada(entrada).filter((c) => c.validado));
  if (!candidato || (candidato.nivel !== 'json-ld' && candidato.nivel !== 'microdatos')) return null;
  return {
    precio: candidato.precio,
    nombre: candidato.datos?.nombre ?? '',
    identificador: candidato.datos?.identificador ?? '',
  };
}
