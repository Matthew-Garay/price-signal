// Price Signal · interfaz/punto-y-clic.js
// Selector de precios con el cursor. Es un script clásico (sin import), inyectado con chrome.scripting.executeScript
// solo cuando la persona pulsa "Capturar" en la extensión o elige la opción del menú contextual.
// No lee datos de la página más que lo necesario: registra el elemento donde hizo clic, lo muestra para confirmar y,
// al guardar, envía los anclajes (selector, ruta dentro de shadow DOM, etiqueta y moneda) al service worker. El
// service worker guarda el producto y lee el precio con ese selector; el resultado vuelve a este panel.
//
// Vistas del panel:
//  1. Selección: se marcan los precios (hasta 5). "Listo" o Esc pasan a confirmar.
//  2. Confirmar: se muestra el precio elegido y el nombre (editable). Guardar en Price Signal o dejarlo pendiente.
//  3. Resultado: precio leído con ese selector, o el motivo si no se pudo (por ejemplo, falta el permiso del sitio).
//
// Decisiones:
//  - El panel vive en un shadowRoot cerrado. Así los estilos de la tienda no lo deforman y el panel no hereda
//    tipografías ni colores de la página. El foco va al botón principal de cada vista, para teclado.
//  - Cancelar y Esc en la confirmación salen sin guardar nada.
//  - Los textos salen de _locales (window.__psTextos, o chrome.i18n como respaldo). Las cifras usan el idioma elegido.
//  - Los clics dentro del panel nunca marcan precios de la página.

(() => {
  if (window.__psSelector) return;
  window.__psSelector = true;

  const MAX_ANCLAJES = 5;
  const MAX_TEXTO_PRECIO = 60;
  const ATRIBUTOS_ESTABLES = ['data-testid', 'data-price', 'data-qa', 'data-test', 'data-automation-id', 'itemprop'];
  // Cuotas, ahorros y cupones no son el precio de contado.
  const PATRON_CUOTA = /\b(?:msi|meses\s+sin\s+intereses|sin\s+intereses|al\s+mes|ahorr(?:as|a|o)|cup[oó]n)\b|\b\d{1,2}\s*x\s*\$?\s*\d/i;
  const seleccion = [];
  let vista = 'seleccion';
  let enviando = false;
  let refs = {};

  // Texto en el idioma elegido en ajustes: el service worker deja los mensajes en window.__psTextos antes de cargar
  // este archivo. Con chrome.i18n solo como respaldo. Si falta la clave, se muestra la clave.
  function texto(clave, variables = {}) {
    let mensaje = window.__psTextos?.[clave] || chrome.i18n.getMessage(clave) || clave;
    for (const [nombre, valor] of Object.entries(variables)) {
      mensaje = mensaje.replaceAll(`{${nombre}}`, String(valor));
    }
    return mensaje;
  }

  // Precio en el formato del idioma elegido. Las cantidades se guardan en unidades menores (centavos, yenes...).
  function formatearPrecio(precio) {
    const valor = precio.minor / 10 ** precio.decimales;
    // Con un "$" a secas no se sabe la moneda: se muestra solo la cifra.
    const moneda = precio.moneda ? { style: 'currency', currency: precio.moneda } : {};
    try {
      return new Intl.NumberFormat(window.__psIdioma || undefined, {
        ...moneda,
        minimumFractionDigits: precio.decimales,
        maximumFractionDigits: precio.decimales,
      }).format(valor);
    } catch {
      return `${valor.toFixed(precio.decimales)} ${precio.moneda ?? ''}`.trim();
    }
  }

  const contenedor = document.createElement('div');
  contenedor.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const raizPanel = contenedor.attachShadow({ mode: 'closed' });
  raizPanel.innerHTML = `
    <style>
      .resalte { position: fixed; border: 2px solid #1f6b4a; background: rgba(31, 107, 74, 0.08);
        border-radius: 3px; pointer-events: none; display: none; }
      .marca { position: fixed; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px;
        background: #1f6b4a; color: #fbf9f4; font: 600 12px/22px ui-sans-serif, system-ui, sans-serif;
        text-align: center; font-variant-numeric: tabular-nums; pointer-events: none; }
      .panel { position: fixed; right: 16px; bottom: 16px; width: 300px; box-sizing: border-box; padding: 16px;
        background: #fbf9f4; color: #1d1f1a; border: 1px solid #d8d2c4; border-radius: 10px;
        box-shadow: 0 10px 28px rgba(29, 31, 26, 0.18);
        font: 14px/1.45 ui-sans-serif, system-ui, "Segoe UI", sans-serif; pointer-events: auto; }
      .titulo { margin: 0 0 6px; font: 600 17px/1.2 Georgia, "Iowan Old Style", serif; }
      .ayuda { margin: 0 0 12px; color: #66655c; }
      .precio { margin: 0 0 12px; font: 600 20px/1.2 Georgia, "Iowan Old Style", serif; font-variant-numeric: tabular-nums; }
      .exito { color: #1f6b4a; font-weight: 600; }
      .aviso { min-height: 18px; margin-bottom: 8px; color: #9a3412; font-size: 13px; }
      .campo { display: grid; gap: 4px; margin-bottom: 12px; color: #66655c; font-size: 13px; }
      .campo input { font: inherit; height: 34px; box-sizing: border-box; width: 100%; padding: 0 10px;
        border: 1px solid #cfc8b8; border-radius: 6px; background: #fff; color: #1d1f1a; }
      .acciones { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
      button { font: inherit; height: 34px; padding: 0 14px; border-radius: 6px; border: 1px solid #cfc8b8;
        background: #fbf9f4; color: #1d1f1a; cursor: pointer; }
      button:disabled { opacity: 0.6; cursor: default; }
      button:focus-visible { outline: 2px solid #1f6b4a; outline-offset: 2px; }
      button.principal { background: #1f6b4a; color: #fbf9f4; border-color: #1f6b4a; }
      .cuenta { font-variant-numeric: tabular-nums; }
    </style>
    <div class="resalte"></div>
    <div class="panel" role="dialog" aria-modal="false"></div>`;
  const panel = raizPanel.querySelector('.panel');
  const resalte = raizPanel.querySelector('.resalte');
  document.documentElement.appendChild(contenedor);

  const estaEnPanel = (evento) => evento.composedPath().includes(contenedor);

  function el(etiqueta, clase = '', textoPlano = '') {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (textoPlano) nodo.textContent = textoPlano;
    return nodo;
  }

  function boton(textoPlano, accion, principal = false) {
    const nodo = el('button', principal ? 'principal' : '', textoPlano);
    nodo.type = 'button';
    nodo.addEventListener('click', accion);
    return nodo;
  }

  function pintar(nodos, titulo) {
    panel.setAttribute('aria-label', titulo);
    panel.replaceChildren(...nodos);
  }

  // Cadena de raíces, de fuera hacia dentro, para resolver elementos dentro de shadowRoot abiertos.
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

  // Selector que identifica el elemento de forma única dentro de su raíz.
  // Primero prueba atributos estables, luego el id, y por último la ruta con clases y posición entre hermanos.
  function selectorEn(elemento, raiz) {
    const unico = (selector) => {
      try {
        const coincidencias = raiz.querySelectorAll(selector);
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

    const partes = [];
    for (let nodo = elemento; nodo && nodo !== raiz && nodo.nodeType === 1; nodo = nodo.parentElement) {
      let parte = nodo.tagName.toLowerCase();
      const clases = [...nodo.classList]
        .filter((clase) => clase.length < 30 && !/\d/.test(clase) && !/^(is-|has-|js-|active|hover|selected)/i.test(clase))
        .slice(0, 2);
      for (const clase of clases) parte += `.${CSS.escape(clase)}`;
      const hermanos = nodo.parentElement
        ? [...nodo.parentElement.children].filter((hermano) => hermano.tagName === nodo.tagName)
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

  function monedaDe(textoPrecio) {
    if (/MX\$|MXN/i.test(textoPrecio)) return 'MXN';
    if (/US\$|USD/i.test(textoPrecio)) return 'USD';
    if (/€|EUR/i.test(textoPrecio)) return 'EUR';
    if (/£|GBP/i.test(textoPrecio)) return 'GBP';
    if (/¥|JPY/i.test(textoPrecio)) return 'JPY';
    return null;
  }

  // Nombre cercano del producto, sin el propio precio, para reconocer la página después.
  function etiquetaDe(elemento) {
    const porAtributo = elemento.getAttribute('aria-label');
    if (porAtributo) return porAtributo.slice(0, 120);
    const bloque = elemento.closest('article, li, section, [class*="product" i], [class*="producto" i]') || elemento.parentElement;
    if (!bloque) return '';
    const copia = bloque.cloneNode(true);
    copia.querySelectorAll('[class*="price" i], [class*="precio" i], script, style').forEach((nodo) => nodo.remove());
    return copia.textContent.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function anclajeDe(elemento) {
    const cadena = cadenaDe(elemento);
    const selectores = cadena.map((eslabon) => selectorEn(eslabon.elemento, eslabon.raiz));
    const textoPrecio = elemento.textContent.replace(/\s+/g, ' ').trim();
    return {
      selector: selectores[selectores.length - 1],
      shadow: selectores.slice(0, -1),
      etiqueta: etiquetaDe(elemento),
      moneda: monedaDe(textoPrecio),
      textoPrecio: textoPrecio.slice(0, MAX_TEXTO_PRECIO),
    };
  }

  // Motivo para no aceptar el elemento, o null si sirve como precio.
  function razonDeRechazo(elemento) {
    for (let nodo = elemento; nodo && nodo.nodeType === 1; nodo = nodo.parentElement) {
      if (['DEL', 'S', 'STRIKE'].includes(nodo.tagName)) return texto('pc_tachado');
      if (/line-through/i.test(nodo.getAttribute('style') || '')) return texto('pc_tachado');
      // Tachado por hoja de estilos: el estilo calculado es la fuente real.
      if (/line-through/i.test(getComputedStyle(nodo).textDecorationLine)) return texto('pc_tachado');
    }
    if (PATRON_CUOTA.test(elemento.textContent ?? '')) return texto('pc_cuota');
    return null;
  }

  function elementoBajo(evento) {
    const objetivo = evento.composedPath()[0];
    return objetivo && objetivo.nodeType === 1 && !estaEnPanel(evento) ? objetivo : null;
  }

  function ubicarResalte(elemento) {
    if (!elemento || vista !== 'seleccion') {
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
    raizPanel.querySelectorAll('.marca').forEach((marca) => marca.remove());
    seleccion.forEach((item, indice) => {
      const caja = item.elemento.getBoundingClientRect();
      const marca = document.createElement('div');
      marca.className = 'marca';
      marca.textContent = String(indice + 1);
      marca.style.left = `${Math.max(0, caja.left - 8)}px`;
      marca.style.top = `${Math.max(0, caja.top - 10)}px`;
      raizPanel.appendChild(marca);
    });
    if (refs.cuenta) refs.cuenta.textContent = String(seleccion.length);
  }

  function mostrarAviso(mensaje) {
    if (refs.aviso) refs.aviso.textContent = mensaje;
  }

  function alMoverCursor(evento) {
    ubicarResalte(elementoBajo(evento));
  }

  function alHacerClic(evento) {
    if (vista !== 'seleccion' || estaEnPanel(evento)) return;
    evento.preventDefault();
    evento.stopPropagation();
    const elemento = elementoBajo(evento);
    if (!elemento) return;
    const indice = seleccion.findIndex((item) => item.elemento === elemento);
    if (indice >= 0) {
      seleccion.splice(indice, 1);
      mostrarAviso('');
      dibujarMarcas();
      return;
    }
    if (seleccion.length >= MAX_ANCLAJES) {
      mostrarAviso(texto('pc_limite', { max: MAX_ANCLAJES }));
      return;
    }
    const motivo = razonDeRechazo(elemento);
    if (motivo) {
      mostrarAviso(motivo);
      return;
    }
    seleccion.push({ elemento, anclaje: anclajeDe(elemento) });
    mostrarAviso('');
    dibujarMarcas();
  }

  function anclajesParaGuardar() {
    return seleccion.map(({ anclaje }) => ({
      selector: anclaje.selector,
      shadow: anclaje.shadow,
      etiqueta: anclaje.etiqueta,
      moneda: anclaje.moneda,
    }));
  }

  function limpiar() {
    document.removeEventListener('mousemove', alMoverCursor, true);
    document.removeEventListener('click', alHacerClic, true);
    document.removeEventListener('keydown', alPresionarTecla, true);
    contenedor.remove();
    window.__psSelector = false;
  }

  function cancelar() {
    seleccion.length = 0;
    limpiar();
  }

  function renderSeleccion() {
    vista = 'seleccion';
    const aviso = el('div', 'aviso');
    aviso.setAttribute('aria-live', 'polite');
    const cuenta = el('span', 'cuenta', String(seleccion.length));
    const listo = boton('', irAConfirmar, true);
    listo.append(el('span', '', texto('pc_listo')), ' (', cuenta, ')');
    refs = { aviso, cuenta, listo };
    pintar([
      el('h2', 'titulo', texto('pc_titulo')),
      el('p', 'ayuda', texto('pc_ayuda', { max: MAX_ANCLAJES })),
      aviso,
      el('div', 'acciones', ''),
    ], texto('pc_titulo'));
    const acciones = panel.querySelector('.acciones');
    acciones.append(boton(texto('pc_cancelar'), cancelar), listo);
    dibujarMarcas();
    listo.focus();
  }

  function irAConfirmar() {
    if (seleccion.length === 0) {
      mostrarAviso(texto('pc_sin_precio'));
      return;
    }
    vista = 'confirmar';
    resalte.style.display = 'none';
    refs = {};
    const nombre = el('input');
    nombre.type = 'text';
    nombre.maxLength = 200;
    nombre.value = (document.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    nombre.setAttribute('aria-label', texto('pc_nombre'));
    // Enter en el nombre guarda, igual que el botón principal.
    nombre.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Enter') return;
      evento.preventDefault();
      enviarGuardado();
    });
    const campo = el('label', 'campo');
    campo.append(el('span', '', texto('pc_nombre')), nombre);
    const aviso = el('div', 'aviso');
    aviso.setAttribute('aria-live', 'polite');
    refs = { aviso, nombre };
    const guardar = boton(texto('pc_guardar_ahora'), () => enviarGuardado(), true);
    const acciones = el('div', 'acciones');
    acciones.append(
      boton(texto('pc_volver'), renderSeleccion),
      boton(texto('pc_guardar_despues'), guardarDespues),
      guardar,
    );
    pintar([
      el('h2', 'titulo', texto('pc_confirmar_titulo')),
      el('p', 'ayuda', texto('pc_confirmar_ayuda')),
      el('p', 'precio', texto('pc_precio_elegido', { precio: seleccion[0].anclaje.textoPrecio })),
      campo,
      aviso,
      acciones,
    ], texto('pc_confirmar_titulo'));
    nombre.focus();
    nombre.select();
  }

  // Guarda en Price Signal con el selector elegido. Mientras espera, el panel no acepta otro envío.
  function enviarGuardado() {
    if (enviando) return;
    enviando = true;
    refs.aviso.textContent = texto('pc_guardando');
    panel.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const nombre = refs.nombre.value.trim();
    chrome.runtime.sendMessage({ tipo: 'capturar-guardar', anclajes: anclajesParaGuardar(), url: location.href, nombre })
      .then((respuesta) => renderResultado(respuesta ?? { ok: false, motivo: texto('pc_error_envio') }))
      .catch(() => renderResultado({ ok: false, motivo: texto('pc_error_envio') }))
      .finally(() => { enviando = false; });
  }

  // Lo deja en la lista de pendientes de Price Signal (ventana de la extensión), como antes.
  function guardarDespues() {
    const anclajes = anclajesParaGuardar();
    limpiar();
    try {
      chrome.runtime.sendMessage({ tipo: 'capturas', anclajes, url: location.href }).catch(() => {});
    } catch {
      // La extensión se recargó mientras se elegía el precio: no hay a quién enviar.
    }
  }

  function renderResultado(respuesta) {
    vista = 'resultado';
    const cuerpo = [el('h2', 'titulo', texto('pc_titulo'))];
    if (respuesta.permiso) {
      cuerpo.push(el('p', 'ayuda', texto('pc_permiso', { origen: respuesta.origen ?? '' })));
    } else if (!respuesta.ok) {
      cuerpo.push(el('p', 'aviso', respuesta.motivo || texto('pc_error_envio')));
    } else if (respuesta.precio) {
      const frase = respuesta.duplicado ? texto('pc_ya_guardado') : texto('pc_guardado', { precio: formatearPrecio(respuesta.precio) });
      cuerpo.push(el('p', 'exito', frase));
      if (respuesta.duplicado) cuerpo.push(el('p', 'precio', formatearPrecio(respuesta.precio)));
    } else {
      cuerpo.push(el('p', 'ayuda', texto('pc_guardado_sin_precio')));
      if (respuesta.motivo) cuerpo.push(el('p', 'aviso', respuesta.motivo));
    }
    const acciones = el('div', 'acciones');
    if (!respuesta.ok && !respuesta.permiso) acciones.append(boton(texto('pc_volver'), irAConfirmar));
    const cerrar = boton(texto('pc_cerrar'), limpiar, true);
    acciones.append(cerrar);
    cuerpo.push(acciones);
    pintar(cuerpo, texto('pc_titulo'));
    cerrar.focus();
  }

  function alPresionarTecla(evento) {
    if (evento.key !== 'Escape') return;
    evento.preventDefault();
    evento.stopPropagation();
    if (vista === 'seleccion' && seleccion.length > 0) {
      irAConfirmar();
      return;
    }
    cancelar();
  }

  document.addEventListener('mousemove', alMoverCursor, true);
  document.addEventListener('click', alHacerClic, true);
  document.addEventListener('keydown', alPresionarTecla, true);
  renderSeleccion();
})();
