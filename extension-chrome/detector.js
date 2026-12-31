// Price Signal · detector.js
// Detección al navegar. Es un script de contenido clásico (MV3 no admite módulos aquí), así que no interpreta
// precios: solo reúne lo que la página declara como producto (JSON-LD y microdatos) y su texto visible, y lo envía
// al service worker. El service worker lo interpreta y valida con extraccion/estructurados.js, igual que la cascada.
// No guarda nada aquí y no envía nada fuera del navegador.

(() => {
  if (window.__psDetector) return;
  window.__psDetector = true;

  // Solo avisa a la extensión que se abrió esta página; la extensión decide si es una tienda que sigues.
  if (window.top === window) {
    chrome.runtime.sendMessage({ tipo: 'pagina-vista' }).catch(() => {});
  }

  const OMITIR = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'S', 'DEL', 'STRIKE']);
  const MAX_TEXTO = 1_000_000;

  // Mismo criterio que textoVisible() de extraccion/heuristica.js: sin scripts, estilos, plantillas ni lo tachado.
  const textoVisible = () => {
    if (!document.body) return '';
    const recorredor = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (nodo) => {
      if (nodo.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const fuera = OMITIR.has(nodo.tagName) || /line-through/i.test(nodo.getAttribute('style') || '');
      return fuera ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    });
    const partes = [];
    for (let nodo = recorredor.nextNode(); nodo; nodo = recorredor.nextNode()) partes.push(nodo.textContent);
    return partes.join(' ').replace(/\s+/g, ' ').slice(0, MAX_TEXTO);
  };

  const jsonld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '');
  const nodoPrecio = document.querySelector('[itemprop="price"]');

  // Sin datos de producto no hay certeza de que la página sea un producto: no se envía nada más.
  if (!jsonld.some((t) => t.includes('Product')) && !nodoPrecio) return;

  // Un precio tachado no es el precio vigente: el microdato dentro de <s>, <del> o <strike> se omite.
  let microdatos = null;
  if (nodoPrecio && !nodoPrecio.closest('s, del, strike')) {
    const monedaNodo = document.querySelector('[itemprop="priceCurrency"]');
    const disponibilidadNodo = document.querySelector('[itemprop="availability"]');
    microdatos = {
      texto: nodoPrecio.getAttribute('content') ?? nodoPrecio.textContent ?? '',
      moneda: monedaNodo?.getAttribute('content') || monedaNodo?.textContent || '',
      disponibilidad: disponibilidadNodo?.getAttribute('href') || disponibilidadNodo?.getAttribute('content') || '',
    };
  }

  chrome.runtime.sendMessage({
    tipo: 'detectado',
    url: location.href,
    titulo: String(document.title ?? ''),
    entrada: { jsonld, microdatos, opengraph: null, texto: textoVisible() },
  }).catch(() => {});
})();
