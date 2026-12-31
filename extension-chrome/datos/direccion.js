// Price Signal · datos/direccion.js
// Direcciones de producto. A la misma página se llega con direcciones distintas (un anuncio, un correo), y dos
// productos de una tienda pueden compartir ruta (?id=1 y ?id=2).

// Parámetros que agregan la publicidad y la analítica: cambian en cada visita y no cambian la página.
const PUBLICIDAD = /^(?:(?:utm|matt|cq|gad)_.*|gclid|gclsrc|gbraid|wbraid|dclid|srsltid|fbclid|msclkid|ttclid|twclid|yclid|igshid|mc_cid|mc_eid|_ga|_gl)$/i;

// La dirección sin publicidad y sin fragmento. "#/..." y "#!..." son rutas de la propia tienda: se quedan.
export function direccionLimpia(url) {
  const destino = new URL(url);
  destino.search = destino.search.slice(1).split('&').filter((parte) => !PUBLICIDAD.test(parte.split('=')[0])).join('&');
  if (!/^#[/!]/.test(destino.hash)) destino.hash = '';
  return destino.href;
}

// Estas tiendas restringen la lectura automática en sus condiciones: no se revisan en segundo plano, solo se leen
// cuando la persona tiene abierta la página del producto. Incluye sus enlaces cortos.
const SOLO_CON_PAGINA = /(?:^|\.)(?:(?:amazon|mercadoli[bv]re)\.(?:com?\.)?[a-z]{2,3}|amzn\.to|a\.co|meli\.la)$/;
export const soloConPaginaAbierta = (url) => SOLO_CON_PAGINA.test(new URL(url).hostname);

// Texto que identifica la página: dos direcciones son la misma si su clave es igual. Un parámetro de más o con otro
// valor cuenta como otra página, porque suele ser otro producto, variante o vendedor. Null si no es una dirección.
// En las tiendas que solo se leen con la página abierta, la ruta ya dice qué producto es y la consulta, de dónde se
// llegó (un anuncio, el buscador): no cuenta, o el precio dejaría de actualizarse al entrar por otro camino.
export function clavePagina(url) {
  try {
    const destino = new URL(direccionLimpia(url));
    if (soloConPaginaAbierta(url)) destino.search = '';
    destino.searchParams.sort();
    return destino.href;
  } catch {
    return null;
  }
}
