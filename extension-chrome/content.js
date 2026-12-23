// Price Signal · selector visual. Se inyecta solo cuando el usuario pulsa "Capturar precio en esta página".
// Resalta el elemento bajo el cursor, ignora precios tachados y guarda cada precio elegido. Puedes elegir
// varios precios en la misma página; Esc termina y muestra el bloque JSON con todos.
(() => {
  if (window.__priceSignalCaptura) return;
  window.__priceSignalCaptura = true;

  const host = document.createElement('div');
  host.setAttribute('data-price-signal', '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  document.documentElement.appendChild(host);
  const raiz = host.attachShadow({ mode: 'closed' });
  raiz.innerHTML = `
    <style>
      :host { all: initial; }
      .marco { position: fixed; border: 2px solid #8b9dff; background: rgba(139, 157, 255, .14);
        border-radius: 6px; pointer-events: none; transition: all 80ms ease-out; box-sizing: border-box; display: none; }
      .barra, .panel { font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #ececf1;
        background: #16181d; border: 1px solid #262a33; box-shadow: 0 12px 40px rgba(0,0,0,.45);
        pointer-events: auto; box-sizing: border-box; }
      .barra { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); padding: 8px 12px;
        border-radius: 10px; white-space: nowrap; }
      .barra b { color: #8b9dff; font-weight: 600; }
      .aviso { margin-top: 6px; font-size: 12px; color: #9097a6; white-space: normal; max-width: 420px; }
      .aviso.error { color: #f87171; }
      .aviso.ok { color: #34d399; }
      .panel { position: fixed; right: 16px; bottom: 16px; width: 320px; padding: 14px; border-radius: 12px; }
      .panel h2 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
      .panel p { margin: 0 0 8px; color: #9097a6; font-size: 12px; }
      .panel pre { margin: 0 0 10px; padding: 10px; border-radius: 8px; background: #0e0f12; color: #ececf1;
        font: 11.5px/1.45 ui-monospace, Consolas, monospace; white-space: pre-wrap; word-break: break-all; max-height: 180px; overflow: auto; }
      .fila { display: flex; gap: 8px; justify-content: flex-end; }
      button { font: inherit; font-size: 12px; font-weight: 600; padding: 6px 12px; border-radius: 8px; cursor: pointer;
        border: 1px solid #262a33; background: transparent; color: #ececf1; }
      button.primario { background: #8b9dff; border-color: #8b9dff; color: #0b0c10; }
      button:focus-visible { outline: 2px solid #8b9dff; outline-offset: 2px; }
      [hidden] { display: none !important; }
    </style>
    <div class="marco"></div>
    <div class="barra"><span class="texto">Haz clic en el precio · <b>Esc</b> cancela</span><div class="aviso" hidden></div></div>
    <div class="panel" hidden></div>`;

  const marco = raiz.querySelector('.marco');
  const barra = raiz.querySelector('.barra');
  const texto = raiz.querySelector('.texto');
  const aviso = raiz.querySelector('.aviso');
  const panel = raiz.querySelector('.panel');

  const cssEscape = (valor) => (window.CSS && CSS.escape ? CSS.escape(valor) : String(valor).replace(/[^a-zA-Z0-9_-]/g, '\\$&'));
  const claseEstable = (c) => c.length <= 32 && !/\d{3,}/.test(c) && !/^(css|sc|jsx|js|svelte|ng)-/.test(c);

  // Tachado: el elemento o alguno de sus ancestros tiene del/s/strike o line-through.
  function estaTachado(nodo) {
    for (let x = nodo; x && x.nodeType === 1; x = x.parentElement) {
      if (x.matches('del, s, strike')) return true;
      if (getComputedStyle(x).textDecorationLine.includes('line-through')) return true;
    }
    return false;
  }

  // Texto vigente del elemento: sin los textos tachados que estén dentro de él.
  function textoVigente(el) {
    const partes = [];
    const recorrer = (nodo) => {
      for (const hijo of nodo.childNodes) {
        if (hijo.nodeType === 3) {
          if (!estaTachado(hijo.parentElement)) partes.push(hijo.textContent);
        } else if (hijo.nodeType === 1 && !hijo.matches('del, s, strike')) {
          recorrer(hijo);
        }
      }
    };
    recorrer(el);
    return partes.join(' ').replace(/\s+/g, ' ').trim();
  }

  // Selector CSS que apunta solo a este elemento. Prefiere #id y clases; si no es único, añade posiciones.
  function selectorEstable(el) {
    const unicoEn = (sel) => {
      try {
        const encontrados = document.querySelectorAll(sel);
        return encontrados.length === 1 && encontrados[0] === el;
      } catch { return false; }
    };
    if (el.id && !/\d{4,}/.test(el.id)) {
      const sel = '#' + cssEscape(el.id);
      if (unicoEn(sel)) return sel;
    }
    let sel = '';
    for (let n = el; n && n.nodeType === 1 && n.tagName !== 'HTML'; n = n.parentElement) {
      let parte = n.tagName.toLowerCase();
      const clases = [...n.classList].filter(claseEstable).slice(0, 2);
      if (clases.length) parte += clases.map((c) => '.' + cssEscape(c)).join('');
      if (n.parentElement) {
        const hermanos = [...n.parentElement.children].filter((h) => h.tagName === n.tagName);
        if (hermanos.length > 1) parte += `:nth-of-type(${hermanos.indexOf(n) + 1})`;
      }
      sel = sel ? `${parte} > ${sel}` : parte;
      if (unicoEn(sel)) return sel;
    }
    return sel;
  }

  const nombreProducto = () => (document.querySelector('h1')?.textContent || document.title || '').trim().slice(0, 160);

  // Precios ya guardados en esta sesión; se muestran al terminar con Esc.
  const guardados = [];
  let objetivoActual = null;

  function resaltar(el) {
    if (!el || el.closest?.('[data-price-signal]')) return;
    const r = el.getBoundingClientRect();
    marco.style.display = 'block';
    marco.style.left = `${r.left}px`;
    marco.style.top = `${r.top}px`;
    marco.style.width = `${r.width}px`;
    marco.style.height = `${r.height}px`;
    objetivoActual = el;
  }

  function mostrarAviso(mensaje, tipo = 'error') {
    aviso.hidden = !mensaje;
    aviso.className = `aviso ${tipo}`;
    aviso.textContent = mensaje || '';
  }

  function mostrarEstado() {
    texto.textContent = '';
    if (guardados.length) {
      texto.append(`Guardados: ${guardados.length} · Haz clic en otro precio · `);
    } else {
      texto.append('Haz clic en el precio · ');
    }
    const tecla = document.createElement('b');
    tecla.textContent = 'Esc';
    texto.append(tecla, guardados.length ? ' termina' : ' cancela');
  }

  function quitarEscuchas() {
    document.removeEventListener('mousemove', alMover, true);
    document.removeEventListener('click', alClic, true);
    document.removeEventListener('mousedown', bloquear, true);
  }

  function cerrar() {
    quitarEscuchas();
    document.removeEventListener('keydown', alTecla, true);
    host.remove();
    window.__priceSignalCaptura = false;
  }

  function alMover(e) {
    resaltar(document.elementFromPoint(e.clientX, e.clientY));
  }

  // Evita que la página reaccione (enlaces, menús) mientras eliges el precio.
  function bloquear(e) {
    if (e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  const esperarPintado = () => new Promise((resolver) => requestAnimationFrame(() => requestAnimationFrame(resolver)));

  async function alClic(e) {
    if (e.composedPath().includes(host)) return; // botones del panel
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = objetivoActual;
    if (!el) return;
    if (estaTachado(el)) return mostrarAviso('Ese precio está tachado. Haz clic en el precio vigente.');
    const valor = textoVigente(el);
    if (!/\d/.test(valor)) return mostrarAviso('No veo un número en ese elemento. Prueba con el precio.');

    const selector = selectorEstable(el);
    const url = location.href;
    const tienda = location.hostname.replace(/^www\./, '');
    // Se oculta el marco antes de la captura de la vista previa y se espera a que la página pinte.
    const r = el.getBoundingClientRect();
    marco.style.display = 'none';
    host.style.display = 'none';
    await esperarPintado();
    let respuesta;
    try {
      respuesta = await chrome.runtime.sendMessage({
        tipo: 'precio-elegido', url, selector, texto: valor, nombre: nombreProducto(),
        rect: { x: r.left, y: r.top, w: r.width, h: r.height }, vw: window.innerWidth, vh: window.innerHeight,
      });
    } catch {
      respuesta = { ok: false, error: 'No pudimos guardar el precio. Recarga la página e intenta de nuevo.' };
    }
    host.style.display = '';
    objetivoActual = null;
    if (!respuesta?.ok) return mostrarAviso(respuesta?.error || 'No pudimos guardar el precio.');
    guardados.push({ tienda, url, selector_css: selector });
    mostrarAviso(guardados.length === 1 ? 'Precio guardado. Puedes elegir otro en esta página.' : 'Precio guardado.', 'ok');
    mostrarEstado();
  }

  // Al terminar: el bloque JSON de todo lo elegido, listo para pegar en productos.json.
  function mostrarResumen() {
    quitarEscuchas();
    marco.style.display = 'none';
    objetivoActual = null;
    barra.hidden = true;
    panel.hidden = false;
    panel.replaceChildren();

    const titulo = document.createElement('h2');
    titulo.textContent = guardados.length === 1 ? 'Precio capturado' : `${guardados.length} precios capturados`;
    const detalle = document.createElement('p');
    detalle.textContent = 'Ya los sigues en Tus productos. Para la lista publicada, pega este bloque en urls_personalizadas de tu producto en productos.json:';
    const json = JSON.stringify(guardados.length === 1 ? guardados[0] : guardados, null, 2);
    const pre = document.createElement('pre');
    pre.textContent = json;
    panel.append(titulo, detalle, pre);

    const fila = document.createElement('div');
    fila.className = 'fila';
    const copiar = document.createElement('button');
    copiar.type = 'button';
    copiar.className = 'primario';
    copiar.textContent = 'Copiar JSON';
    copiar.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(json); copiar.textContent = 'Copiado'; } catch { copiar.textContent = 'No se pudo copiar'; }
    });
    const salir = document.createElement('button');
    salir.type = 'button';
    salir.textContent = 'Cerrar';
    salir.addEventListener('click', cerrar);
    fila.append(copiar, salir);
    panel.append(fila);
    document.addEventListener('keydown', alTecla, true);
  }

  function alTecla(e) {
    if (e.key !== 'Escape') return;
    if (!panel.hidden || !guardados.length) return cerrar(); // Esc cierra el resumen o cancela
    mostrarResumen();
  }

  document.addEventListener('mousemove', alMover, true);
  document.addEventListener('mousedown', bloquear, true);
  document.addEventListener('click', alClic, true);
  document.addEventListener('keydown', alTecla, true);
})();
