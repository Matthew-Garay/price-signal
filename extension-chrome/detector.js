// Detección al navegar: corre en páginas https y solo lee datos estructurados de producto
// (JSON-LD o microdatos). No guarda nada aquí y no envía nada fuera del navegador:
// solo manda el resultado a la extensión, que decide si hay una coincidencia con tus productos.
(() => {
  if (window.__psDetector || !globalThis.PPParser) return;
  window.__psDetector = true;

  // Solo avisa a la extensión que se abrió esta página; la extensión decide si es una tienda que sigues.
  if (window.top === window) {
    chrome.runtime.sendMessage({ tipo: 'pagina-vista' }).catch(() => {});
  }

  let lectura;
  try {
    lectura = PPParser.extraerPrecio(document, {});
  } catch {
    return;
  }
  // Sin datos estructurados no hay certeza de que la página sea un producto: se ignora.
  if (!lectura || !lectura.ok || !lectura.validado || !lectura.precio) return;
  if (lectura.nivel !== 'json-ld' && lectura.nivel !== 'microdatos') return;

  const { precio } = lectura;
  chrome.runtime.sendMessage({
    tipo: 'detectado',
    url: location.href,
    nombre: String(lectura.datos?.nombre ?? document.title ?? '').slice(0, 200),
    identificador: String(lectura.datos?.identificador ?? '').slice(0, 80),
    precio: { minor: precio.minor, moneda: precio.moneda, decimales: precio.decimales },
  }).catch(() => {});
})();
