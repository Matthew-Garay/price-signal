// Price Signal · content.js (Fase 1)
// Selector visual: el usuario marca los precios con el cursor (varios si hace falta). Al terminar, envía anclajes
// estables al service worker. Se inyecta con chrome.scripting.executeScript y no lee datos de la página.
// Esc termina y guarda; el botón Cancelar sale sin guardar. El panel usa un shadowRoot cerrado para no tomar
// estilos de la página.

(() => {
  if (window.__psSelector) return;
  window.__psSelector = true;

  const MAX_ANCLAJES = 5;
  const ATRIBUTOS_ESTABLES = ['data-testid', 'data-price', 'data-qa', 'data-test', 'data-automation-id', 'itemprop'];
  const PATRON_CUOTA = /\b(?:msi|meses\s+sin\s+intereses|sin\s+intereses|al\s+mes|ahorr(?:as|a|o)|cup[oó]n)\b|\b\d{1,2}\s*x\s*\$?\s*\d/i;
  const seleccion = [];

  const contenedor = document.createElement('div');
  contenedor.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const raizPanel = contenedor.attachShadow({ mode: 'closed' });
  raizPanel.innerHTML = `
    <style>
      .resalte { position: fixed; border: 2px solid #1f7a4d; background: rgba(31,122,77,.08);
        pointer-events: none; border-radius: 3px; display: none; }
      .marca { position: fixed; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px;
        background: #1f7a4d; color: #fff; font: 600 12px/22px system-ui, sans-serif; text-align: center;
        pointer-events: none; }
      .panel { position: fixed; right: 16px; bottom: 16px; width: 280px; padding: 14px;
        background: #fff; color: #1d2723; border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.2);
        font: 14px/1.4 system-ui, sans-serif; pointer-events: auto; }
      .panel h2 { margin: 0 0 6px; font-size: 15px; }
      .panel p { margin: 0 0 10px; color: #4a5751; }
      .aviso { color: #9a3412; min-height: 18px; margin-bottom: 8px; }
      .acciones { display: flex; gap: 8px; justify-content: flex-end; }
      button { font: inherit; padding: 7px 12px; border-radius: 6px; border: 1px solid #b8c4bd;
        background: #fff; cursor: pointer; }
      button.principal { background: #1f7a4d; color: #fff; border-color: #1f7a4d; }
    </style>
    <div class="resalte"></div>
    <div class="panel" role="dialog" aria-label="Elegir precios">
      <h2>Elige el precio</h2>
      <p>Haz clic en el precio de contado. Puedes marcar hasta ${MAX_ANCLAJES}. Esc guarda y cierra.</p>
      <div class="aviso" aria-live="polite"></div>
      <div class="acciones">
        <button type="button" data-accion="cancelar">Cancelar</button>
        <button type="button" class="principal" data-accion="terminar">Listo (<span class="cuenta">0</span>)</button>
      </div>
    </div>`;
  document.documentElement.appendChild(contenedor);

  const resalte = raizPanel.querySelector('.resalte');
  const aviso = raizPanel.querySelector('.aviso');
  const cuenta = raizPanel.querySelector('.cuenta');

  const mostrarAviso = (texto) => { aviso.textContent = texto; };
  const estaEnPanel = (evento) => evento.composedPath().includes(contenedor);

  // Cadena de raíces: de fuera hacia dentro, para resolver elementos dentro de shadowRoot abiertos.
  function cadenaDe(elemento) {
    const cadena = [];
    let nodo = elemento;
    for (;;) {
      const raiz = nodo.getRootNode();
      cadena.unshift({ elemento: nodo, raiz });
      if (!(raiz instanceof ShadowRoot)) break;
      nodo = raiz.host;
    }
    return cadena;
  }

  // Selector único dentro de la raíz indicada. Prueba atributos estables, luego sufijos de la ruta.
  function selectorEn(elemento, raiz) {
    const unico = (sel) => {
      try {
        const coincidencias = raiz.querySelectorAll(sel);
        return coincidencias.length === 1 && coincidencias[0] === elemento;
      } catch {
        return false;
      }
    };
    for (const atributo of ATRIBUTOS_ESTABLES) {
      if (!elemento.hasAttribute(atributo)) continue;
      const valor = elemento.getAttribute(atributo);
      if (!valor || valor.length > 60) continue;
      const candidato = `${elemento.tagName.toLowerCase()}[${atributo}="${CSS.escape(valor)}"]`;
      if (unico(candidato)) return candidato;
    }
    if (elemento.id && !/\d{3,}/.test(elemento.id)) {
      const candidato = `#${CSS.escape(elemento.id)}`;
      if (unico(candidato)) return candidato;
    }

    // Ruta desde la raíz, con clases estables y posición entre hermanos.
    const partes = [];
    for (let nodo = elemento; nodo && nodo !== raiz && nodo.nodeType === 1; nodo = nodo.parentElement) {
      let parte = nodo.tagName.toLowerCase();
      const clases = [...nodo.classList]
        .filter((c) => c.length < 30 && !/\d/.test(c) && !/^(is-|has-|js-|active|hover|selected)/i.test(c))
        .slice(0, 2);
      for (const clase of clases) parte += `.${CSS.escape(clase)}`;
      const hermanos = nodo.parentElement
        ? [...nodo.parentElement.children].filter((h) => h.tagName === nodo.tagName)
        : [nodo];
      if (hermanos.length > 1) parte += `:nth-of-type(${hermanos.indexOf(nodo) + 1})`;
      partes.unshift(parte);
    }
    for (let k = 1; k <= partes.length; k++) {
      const candidato = partes.slice(partes.length - k).join(' > ');
      if (unico(candidato)) return candidato;
    }
    return partes.join(' > ');
  }

  function monedaDe(texto) {
    if (/MX\$|MXN/i.test(texto)) return 'MXN';
    if (/US\$|USD/i.test(texto)) return 'USD';
    if (/€|EUR/i.test(texto)) return 'EUR';
    if (/£|GBP/i.test(texto)) return 'GBP';
    if (/¥|JPY/i.test(texto)) return 'JPY';
    return null;
  }

  // Texto que ayuda a reconocer el producto: nombre cercano sin el propio precio.
  function etiquetaDe(elemento) {
    const porAtributo = elemento.getAttribute('aria-label');
    if (porAtributo) return porAtributo.slice(0, 120);
    const bloque = elemento.closest('article, li, section, [class*="product" i], [class*="producto" i]') || elemento.parentElement;
    if (!bloque) return '';
    const clon = bloque.cloneNode(true);
    clon.querySelectorAll('[class*="price" i], [class*="precio" i], script, style').forEach((n) => n.remove());
    return clon.textContent.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function anclajeDe(elemento) {
    const cadena = cadenaDe(elemento);
    const selectores = cadena.map((eslabon) => selectorEn(eslabon.elemento, eslabon.raiz));
    const texto = elemento.textContent.replace(/\s+/g, ' ').trim();
    return {
      selector: selectores[selectores.length - 1],
      shadow: selectores.slice(0, -1),
      etiqueta: etiquetaDe(elemento),
      moneda: monedaDe(texto),
      texto: texto.slice(0, 40),
      _el: elemento,
    };
  }

  function razonDeRechazo(elemento) {
    for (let n = elemento; n && n.nodeType === 1; n = n.parentElement) {
      if (['DEL', 'S', 'STRIKE'].includes(n.tagName)) return 'Ese precio está tachado. Elige el precio vigente.';
      if (/line-through/i.test(n.getAttribute('style') || '')) return 'Ese precio está tachado. Elige el precio vigente.';
      // Tachado por hoja de estilos (clases): el estilo calculado es la fuente real.
      if (/line-through/i.test(getComputedStyle(n).textDecorationLine)) return 'Ese precio está tachado. Elige el precio vigente.';
    }
    if (PATRON_CUOTA.test(elemento.textContent ?? '')) {
      return 'Parece un monto de cuota o un ahorro. Elige el precio de contado.';
    }
    return null;
  }

  function elementoBajo(evento) {
    const objetivo = evento.composedPath()[0];
    return objetivo && objetivo.nodeType === 1 && !estaEnPanel(evento) ? objetivo : null;
  }

  function ubicarResalte(elemento) {
    if (!elemento) {
      resalte.style.display = 'none';
      return;
    }
    const caja = elemento.getBoundingClientRect();
    Object.assign(resalte.style, {
      display: 'block',
      left: `${caja.left}px`,
      top: `${caja.top}px`,
      width: `${caja.width}px`,
      height: `${caja.height}px`,
    });
  }

  function dibujarMarcas() {
    raizPanel.querySelectorAll('.marca').forEach((m) => m.remove());
    seleccion.forEach((item, indice) => {
      const caja = item.el.getBoundingClientRect();
      const marca = document.createElement('div');
      marca.className = 'marca';
      marca.textContent = String(indice + 1);
      marca.style.left = `${Math.max(0, caja.left - 8)}px`;
      marca.style.top = `${Math.max(0, caja.top - 10)}px`;
      raizPanel.appendChild(marca);
    });
    cuenta.textContent = String(seleccion.length);
  }

  function alHacerMovimiento(evento) {
    ubicarResalte(elementoBajo(evento));
  }

  function alHacerClic(evento) {
    if (estaEnPanel(evento)) return;
    evento.preventDefault();
    evento.stopPropagation();
    const elemento = elementoBajo(evento);
    if (!elemento) return;
    const indice = seleccion.findIndex((item) => item.el === elemento);
    if (indice >= 0) {
      seleccion.splice(indice, 1);
      mostrarAviso('');
      dibujarMarcas();
      return;
    }
    if (seleccion.length >= MAX_ANCLAJES) {
      mostrarAviso(`Puedes marcar hasta ${MAX_ANCLAJES} precios.`);
      return;
    }
    const motivo = razonDeRechazo(elemento);
    if (motivo) {
      mostrarAviso(motivo);
      return;
    }
    const ancla = anclajeDe(elemento);
    seleccion.push({ el: ancla._el, ancla });
    mostrarAviso('');
    dibujarMarcas();
  }

  function limpiar() {
    document.removeEventListener('mousemove', alHacerMovimiento, true);
    document.removeEventListener('click', alHacerClic, true);
    document.removeEventListener('keydown', alPresionarTecla, true);
    contenedor.remove();
    window.__psSelector = false;
  }

  function terminar() {
    const anclajes = seleccion.map(({ ancla }) => ({
      selector: ancla.selector,
      shadow: ancla.shadow,
      etiqueta: ancla.etiqueta,
      moneda: ancla.moneda,
    }));
    limpiar();
    if (anclajes.length === 0) return;
    // La URL viaja en el mensaje: con activeTab, sender.tab.url puede venir vacío.
    chrome.runtime.sendMessage({ tipo: 'capturas', anclajes, url: location.href }).catch(() => {});
  }

  function alPresionarTecla(evento) {
    if (evento.key === 'Escape') {
      evento.preventDefault();
      evento.stopPropagation();
      terminar();
    }
  }

  raizPanel.querySelector('[data-accion="terminar"]').addEventListener('click', terminar);
  raizPanel.querySelector('[data-accion="cancelar"]').addEventListener('click', () => {
    seleccion.length = 0;
    limpiar();
  });

  document.addEventListener('mousemove', alHacerMovimiento, true);
  document.addEventListener('click', alHacerClic, true);
  document.addEventListener('keydown', alPresionarTecla, true);
})();
