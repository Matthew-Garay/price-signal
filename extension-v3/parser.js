// Price Signal · parser.js (Fase 1)
// Extracción de precios: JSON-LD, microdatos, OpenGraph, anclajes visuales y precios comunes.
// Sirve como script clásico (content script, documento offscreen, chrome.scripting) y como módulo importado
// (service worker). Siempre expone globalThis.PPParser.
//
// Convenciones:
// - Todo precio se guarda como entero en la unidad mínima de su moneda ("minor": centavos en MXN/USD/EUR,
//   yenes en JPY). Un precio de -1 (CENTINELA_SIN_STOCK) significa agotado.
// - Un precio solo se considera "validado" si su valor aparece en el texto visible de la página.

(function (raiz) {
  'use strict';

  const DECIMALES_POR_MONEDA = { MXN: 2, USD: 2, EUR: 2, GBP: 2, JPY: 0, KRW: 0, CLP: 0 };
  const CENTINELA_SIN_STOCK = -1;
  const MAX_NODOS_JSON = 2000;
  const MAX_COINCIDENCIAS_VISIBLES = 5000;

  // Textos de cuotas, plazos, ahorros o cupones: un número cerca de estas palabras no es el precio del producto.
  const PATRON_CUOTA = /\b(?:msi|meses\s+sin\s+intereses|sin\s+intereses|\/\s*mes|al\s+mes|ahorr(?:as|a|o)|cup[oó]n|pagos?\s+de)\b|\b\d{1,2}\s*x\s*\$?\s*\d/i;

  // Monedas por símbolo o código. "$" a secas no basta: se usa la moneda por defecto.
  const SIMBOLOS_MONEDA = [
    [/MX\$|\bMXN\b/i, 'MXN'],
    [/US\$|\bUSD\b/i, 'USD'],
    [/€|\bEUR\b/i, 'EUR'],
    [/£|\bGBP\b/i, 'GBP'],
    [/¥|\bJPY\b/i, 'JPY'],
    [/₩|\bKRW\b/i, 'KRW'],
    [/\bCLP\b/i, 'CLP'],
  ];

  // Un número con separadores de miles (espacio, punto, coma o apóstrofo) o un decimal de 1 a 3 cifras.
  const NUMERO = /\d{1,3}(?:[ .,']\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/;

  const ETIQUETAS_TACHADAS = new Set(['DEL', 'S', 'STRIKE']);
  const SELECTORES_PRECIO_COMUNES = ['[itemprop="price"]', '[data-price]', '[class*="price" i]', '[class*="precio" i]'];

  function detectarMoneda(texto) {
    for (const [patron, codigo] of SIMBOLOS_MONEDA) {
      if (patron.test(texto)) return codigo;
    }
    return null;
  }

  // "1,299.50", "1.299,50", "1 299,50", "12,800" (yenes), "4,699", "12,99": decide qué separador es decimal.
  function interpretarNumero(token, decimales) {
    const limpio = token.replace(/[ '\u00a0\u202f]/g, '');
    const ultimo = Math.max(limpio.lastIndexOf('.'), limpio.lastIndexOf(','));
    if (ultimo === -1) return Number(limpio);
    const separador = limpio[ultimo];
    const parteDecimal = limpio.slice(ultimo + 1);
    const repeticiones = limpio.split(separador).length - 1;
    const esDecimal = decimales > 0 && repeticiones === 1 && parteDecimal.length <= 2;
    if (esDecimal) {
      const parteEntera = limpio.slice(0, ultimo).replace(/[.,]/g, '') || '0';
      return Number(`${parteEntera}.${parteDecimal}`);
    }
    return Number(limpio.replace(/[.,]/g, ''));
  }

  // Convierte texto o número en { minor, moneda, decimales }. Devuelve null si no hay un precio válido.
  function parsearMonto(entrada, monedaPorDefecto = null) {
    if (typeof entrada === 'number') {
      if (!Number.isFinite(entrada) || entrada <= 0) return null;
      const decimales = DECIMALES_POR_MONEDA[monedaPorDefecto] ?? 2;
      return { minor: Math.round(entrada * 10 ** decimales), moneda: monedaPorDefecto, decimales };
    }
    const texto = String(entrada ?? '').replace(/\s+/g, ' ').trim();
    if (!texto || PATRON_CUOTA.test(texto)) return null;
    const coincidencia = texto.match(NUMERO);
    if (!coincidencia) return null;
    const moneda = detectarMoneda(texto) ?? monedaPorDefecto;
    const decimales = DECIMALES_POR_MONEDA[moneda] ?? 2;
    const valor = interpretarNumero(coincidencia[0], decimales);
    if (!Number.isFinite(valor) || valor <= 0) return null;
    return { minor: Math.round(valor * 10 ** decimales), moneda, decimales };
  }

  // Disponibilidad de schema.org o de texto libre: true con stock, false agotado, null si no se sabe.
  function disponibilidadDe(texto) {
    const valor = String(texto ?? '');
    if (/OutOfStock|SoldOut|Discontinued/i.test(valor)) return false;
    if (/InStock|LimitedAvailability|PreOrder|PreSale|BackOrder|OnlineOnly|InStoreOnly/i.test(valor)) return true;
    return null;
  }

  // ¿El nodo está dentro de un texto tachado? Revisa <del>, <s>, <strike>, style inline y, si existe, la
  // hoja de estilos calculada (solo en documentos vivos).
  function estaTachado(nodo) {
    for (let n = nodo; n; n = n.parentElement) {
      if (n.nodeType !== 1) continue;
      if (ETIQUETAS_TACHADAS.has(n.tagName)) return true;
      const estilo = n.getAttribute('style') || '';
      if (/line-through/i.test(estilo)) return true;
      const vista = n.ownerDocument && n.ownerDocument.defaultView;
      if (vista && typeof vista.getComputedStyle === 'function' && vista.getComputedStyle(n).textDecorationLine.includes('line-through')) {
        return true;
      }
    }
    return false;
  }

  // Texto visible de un elemento, sin lo tachado.
  function textoVigente(elemento) {
    const partes = [];
    const recorrer = (nodo) => {
      for (const hijo of nodo.childNodes) {
        if (hijo.nodeType === 3) {
          if (!estaTachado(hijo.parentElement)) partes.push(hijo.textContent);
        } else if (hijo.nodeType === 1 && !ETIQUETAS_TACHADAS.has(hijo.tagName)) {
          recorrer(hijo);
        }
      }
    };
    recorrer(elemento);
    return partes.join(' ').replace(/\s+/g, ' ').trim();
  }

  // Texto del bloque más cercano (hasta 3 niveles) para decidir si el número es una cuota.
  function contextoCercano(elemento) {
    let n = elemento;
    for (let i = 0; i < 3 && n.parentElement; i++) {
      n = n.parentElement;
      const texto = n.textContent.replace(/\s+/g, ' ').trim();
      if (texto.length >= 40 && texto.length <= 160) return texto;
    }
    return elemento.textContent.replace(/\s+/g, ' ').trim();
  }

  function contextoEsCuota(elemento) {
    return PATRON_CUOTA.test(contextoCercano(elemento));
  }

  // Texto visible de toda la página (sin scripts, estilos ni plantillas).
  function textoVisible(documento) {
    const cuerpo = documento.body;
    if (!cuerpo) return '';
    const omitir = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
    const recorredor = documento.createTreeWalker(cuerpo, 4 /* NodeFilter.SHOW_TEXT */);
    const partes = [];
    let nodo = recorredor.nextNode();
    while (nodo) {
      if (!omitir.has(nodo.parentElement?.tagName)) partes.push(nodo.textContent);
      nodo = recorredor.nextNode();
    }
    return partes.join(' ').replace(/\s+/g, ' ');
  }

  // ¿El precio aparece en el texto visible de la página con el mismo valor?
  function validarContraVisible(precio, documento) {
    if (!precio || precio.minor <= 0) return false;
    const texto = textoVisible(documento);
    const decimales = precio.decimales ?? DECIMALES_POR_MONEDA[precio.moneda] ?? 2;
    const coincidencias = texto.matchAll(new RegExp(NUMERO.source, 'g'));
    let revisadas = 0;
    for (const coincidencia of coincidencias) {
      if (++revisadas > MAX_COINCIDENCIAS_VISIBLES) break;
      const valor = interpretarNumero(coincidencia[0], decimales);
      if (Number.isFinite(valor) && Math.round(valor * 10 ** decimales) === precio.minor) return true;
    }
    return false;
  }

  // Página de verificación (captcha, desafío de Cloudflare o acceso denegado).
  function detectarBloqueo(documento) {
    const titulo = String(documento.title || '');
    if (/just a moment|attention required|captcha|access denied|acceso denegado/i.test(titulo)) return true;
    const cuerpo = (documento.body?.textContent || '').slice(0, 4000);
    const patronCuerpo = /just a moment|cf-challenge|captcha|verifica que eres humano|unusual traffic/i;
    return patronCuerpo.test(cuerpo) && !documento.querySelector('script[type="application/ld+json"]');
  }

  // ---------- Nivel 1: JSON-LD (Schema.org Product / Offer) ----------

  function nodosProductoLd(documento) {
    const productos = [];
    let visitados = 0;
    const visitar = (nodo, profundidad) => {
      if (!nodo || typeof nodo !== 'object' || profundidad > 12 || visitados++ > MAX_NODOS_JSON) return;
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
    for (const script of documento.querySelectorAll('script[type="application/ld+json"]')) {
      let datos;
      try {
        datos = JSON.parse(script.textContent);
      } catch {
        continue;
      }
      visitar(datos, 0);
    }
    return productos;
  }

  function ofertasDe(producto) {
    const ofertas = [];
    for (const oferta of [].concat(producto.offers ?? [])) {
      if (!oferta || typeof oferta !== 'object') continue;
      if (Array.isArray(oferta.offers)) oferta.offers.forEach((o) => o && typeof o === 'object' && ofertas.push(o));
      ofertas.push(oferta);
    }
    return ofertas;
  }

  // Un rango ("$100 - $200") no es un precio exacto: no se usa. Solo se leen price, lowPrice o priceSpecification.price.
  function precioDeOferta(oferta) {
    const especificacion = [].concat(oferta.priceSpecification ?? [])[0] ?? {};
    // lowPrice no se usa: en AggregateOffer es el inicio de un rango de variantes, no el precio del producto.
    const bruto = oferta.price ?? especificacion.price;
    if (bruto === undefined || bruto === null || bruto === '') return null;
    const moneda = oferta.priceCurrency ?? especificacion.priceCurrency ?? null;
    const monedaNormal = moneda ? String(moneda).trim().toUpperCase() : null;
    const monto = parsearMonto(typeof bruto === 'number' ? bruto : String(bruto), monedaNormal);
    return monto ? { ...monto, moneda: monedaNormal || monto.moneda } : null;
  }

  function datosDeProducto(producto) {
    const imagen = [].concat(producto.image ?? [])[0];
    const gtin = [producto.gtin13, producto.gtin12, producto.gtin8, producto.gtin, producto.upc, producto.ean, producto.mpn, producto.sku]
      .find((v) => typeof v === 'string' || typeof v === 'number');
    return {
      nombre: String(producto.name ?? '').slice(0, 200),
      imagen: typeof imagen === 'string' ? imagen : String(imagen?.url ?? ''),
      identificador: gtin === undefined ? '' : String(gtin).slice(0, 64),
    };
  }

  function extraerJsonLd(documento) {
    for (const producto of nodosProductoLd(documento)) {
      for (const oferta of ofertasDe(producto)) {
        const precio = precioDeOferta(oferta);
        if (!precio) continue;
        const disponible = disponibilidadDe(oferta.availability ?? producto.availability);
        const validado = validarContraVisible(precio, documento);
        const salida = disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio;
        return { precio: salida, nivel: 'json-ld', disponible, validado, datos: datosDeProducto(producto) };
      }
    }
    return null;
  }

  // ---------- Nivel 2: microdatos y OpenGraph ----------

  function extraerMicrodatos(documento) {
    const nodo = documento.querySelector('[itemprop="price"]');
    if (!nodo) return null;
    const monedaNodo = documento.querySelector('[itemprop="priceCurrency"]');
    const moneda = (monedaNodo?.getAttribute('content') || monedaNodo?.textContent || '').trim().toUpperCase() || null;
    const precio = parsearMonto(nodo.getAttribute('content') ?? textoVigente(nodo), moneda);
    if (!precio) return null;
    const disponibilidadNodo = documento.querySelector('[itemprop="availability"]');
    const disponible = disponibilidadDe(disponibilidadNodo?.getAttribute('href') || disponibilidadNodo?.getAttribute('content') || '');
    return {
      precio: disponible === false ? { ...precio, minor: CENTINELA_SIN_STOCK } : precio,
      nivel: 'microdatos',
      disponible,
      validado: validarContraVisible(precio, documento),
      datos: { nombre: '', imagen: '', identificador: '' },
    };
  }

  function extraerOpenGraph(documento) {
    const meta = (nombre) => documento.querySelector(`meta[property="${nombre}"], meta[name="${nombre}"]`)?.getAttribute('content') ?? '';
    const bruto = meta('product:price:amount') || meta('og:price:amount');
    if (!bruto) return null;
    const moneda = (meta('product:price:currency') || meta('og:price:currency')).trim().toUpperCase() || null;
    const precio = parsearMonto(bruto, moneda);
    if (!precio) return null;
    return {
      precio,
      nivel: 'opengraph',
      disponible: null,
      validado: validarContraVisible(precio, documento),
      datos: { nombre: meta('og:title').slice(0, 200), imagen: meta('og:image'), identificador: '' },
    };
  }

  // ---------- Nivel 3: anclajes visuales (elegidos por el usuario) ----------

  // Un anclaje puede estar dentro de shadowRoot abiertos: "shadow" lista los hosts en orden, de fuera hacia dentro.
  function resolverElemento(documento, anclaje) {
    let contexto = documento;
    for (const host of anclaje.shadow ?? []) {
      const elemento = contexto.querySelector(host);
      if (!elemento || !elemento.shadowRoot) return null;
      contexto = elemento.shadowRoot;
    }
    try {
      return contexto.querySelector(anclaje.selector);
    } catch {
      return null;
    }
  }

  function leerAnclaje(documento, anclaje) {
    const elemento = resolverElemento(documento, anclaje);
    if (!elemento) return { ok: false, motivo: 'el elemento elegido ya no está en la página' };
    const texto = textoVigente(elemento);
    const precio = parsearMonto(texto, anclaje.moneda ?? null);
    if (!precio) return { ok: false, motivo: 'el elemento elegido no contiene un precio' };
    return { ok: true, precio, nivel: 'anclaje', disponible: null, validado: true, datos: { nombre: '', imagen: '', identificador: '' } };
  }

  // ---------- Nivel 4: selectores comunes de tienda (sin datos del usuario) ----------

  function precioComun(documento, moneda) {
    for (const selector of SELECTORES_PRECIO_COMUNES) {
      for (const elemento of [...documento.querySelectorAll(selector)].slice(0, 30)) {
        if (contextoEsCuota(elemento)) continue;
        const texto = textoVigente(elemento);
        if (!texto || texto.length > 60) continue;
        const precio = parsearMonto(elemento.getAttribute('content') ?? elemento.getAttribute('data-price') ?? texto, moneda);
        if (precio) {
          return { precio, nivel: 'comun', disponible: null, validado: validarContraVisible(precio, documento), datos: { nombre: '', imagen: '', identificador: '' } };
        }
      }
    }
    return null;
  }

  // ---------- Punto de entrada ----------

  // opciones: { anclajes: [...], moneda: 'MXN' }. Devuelve { ok, precio, nivel, validado, disponible, datos }
  // o { ok: false, bloqueado?, motivo }.
  function extraerPrecio(documento, opciones = {}) {
    const anclajes = Array.isArray(opciones.anclajes) ? opciones.anclajes : [];
    const moneda = opciones.moneda ?? null;
    if (detectarBloqueo(documento)) {
      return { ok: false, bloqueado: true, motivo: 'la página pidió verificación (CAPTCHA o desafío)' };
    }

    const noValidados = [];
    const estructurados = [() => extraerJsonLd(documento), () => extraerMicrodatos(documento), () => extraerOpenGraph(documento)];
    for (const leer of estructurados) {
      const resultado = leer();
      if (!resultado) continue;
      if (resultado.validado) return { ok: true, ...resultado };
      noValidados.push(resultado);
    }

    for (const anclaje of anclajes) {
      const resultado = leerAnclaje(documento, anclaje);
      if (resultado.ok) return { ok: true, ...resultado };
    }

    const comun = precioComun(documento, moneda);
    if (comun) return { ok: true, ...comun };

    if (noValidados.length) return { ok: true, ...noValidados[0] };
    return { ok: false, motivo: 'no se encontró un precio en la página' };
  }

  raiz.PPParser = {
    CENTINELA_SIN_STOCK,
    DECIMALES_POR_MONEDA,
    PATRON_CUOTA,
    NUMERO,
    detectarMoneda,
    parsearMonto,
    interpretarNumero,
    disponibilidadDe,
    textoVigente,
    estaTachado,
    contextoEsCuota,
    validarContraVisible,
    detectarBloqueo,
    resolverElemento,
    leerAnclaje,
    extraerPrecio,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
