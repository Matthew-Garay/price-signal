// Se inyecta solo cuando el usuario pulsa "Elegir precio con un clic" (permiso activeTab).
// Resalta el elemento bajo el cursor, descarta precios tachados y envía el selector al service worker.
(() => {
  if (window.__monitorPrecios) return;
  window.__monitorPrecios = true;

  const estilo = document.createElement('style');
  estilo.textContent = '.__mp-resalte{outline:3px solid #b93a22!important;outline-offset:2px!important;cursor:crosshair!important}';

  const aviso = document.createElement('div');
  aviso.setAttribute('role', 'status');
  aviso.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
    'background:#17161a;color:#ffc83d;font:700 14px system-ui,sans-serif;padding:10px 16px;border-radius:10px;' +
    'box-shadow:0 6px 18px rgba(0,0,0,.35);transition:opacity .2s';
  aviso.textContent = 'Haz clic en el precio actual · Esc para cancelar';
  document.documentElement.append(estilo, aviso);

  const tachado = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if ((getComputedStyle(n).textDecorationLine || '').includes('line-through')) return true;
      if (['S', 'DEL', 'STRIKE'].includes(n.tagName)) return true;
    }
    return false;
  };

  // Ruta CSS corta: usa el id si es único; si no, tipo de elemento y posición entre hermanos.
  const selectorDe = (el) => {
    const partes = [];
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll('#' + CSS.escape(n.id)).length === 1) {
        partes.unshift('#' + CSS.escape(n.id));
        break;
      }
      let pos = 1;
      for (let h = n.previousElementSibling; h; h = h.previousElementSibling) {
        if (h.tagName === n.tagName) pos++;
      }
      partes.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${pos})`);
    }
    return partes.join(' > ');
  };

  let actual = null;
  const marcar = (e) => {
    if (e.target === aviso) return;
    actual?.classList.remove('__mp-resalte');
    actual = e.target;
    actual.classList.add('__mp-resalte');
  };

  const terminar = (texto) => {
    removeEventListener('mouseover', marcar, true);
    removeEventListener('click', elegir, true);
    removeEventListener('keydown', tecla, true);
    actual?.classList.remove('__mp-resalte');
    estilo.remove();
    aviso.textContent = texto;
    setTimeout(() => aviso.remove(), 2500);
    window.__monitorPrecios = false;
  };

  async function elegir(e) {
    if (e.target === aviso) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.target;
    if (tachado(el)) {
      aviso.textContent = 'Ese precio está tachado. Elige el precio actual.';
      return;
    }
    const texto = (el.innerText || el.textContent || '').trim();
    if (!/\d/.test(texto)) {
      aviso.textContent = 'Ese elemento no tiene un precio. Prueba con otro · Esc para cancelar';
      return;
    }
    try {
      const respuesta = await chrome.runtime.sendMessage({
        tipo: 'precio-elegido',
        url: location.href,
        selector: selectorDe(el),
        texto: texto.slice(0, 80),
        nombre: document.querySelector('meta[property="og:title"]')?.content || document.title,
      });
      terminar(respuesta?.ok ? 'Listo: seguimos este precio.' : (respuesta?.error || 'No pudimos guardarlo.'));
    } catch {
      terminar('No pudimos guardarlo. Vuelve a intentarlo.');
    }
  }

  const tecla = (e) => {
    if (e.key === 'Escape') terminar('Cancelado.');
  };

  addEventListener('mouseover', marcar, true);
  addEventListener('click', elegir, true);
  addEventListener('keydown', tecla, true);
})();
