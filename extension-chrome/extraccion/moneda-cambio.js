// Price Signal · extraccion/moneda-cambio.js
// Conversión de precios entre monedas. Funciones puras: las tasas llegan ya descargadas y guardadas en caché
// (datos/almacen.js guarda la caché y la descarga la hace el background). Todas las tasas son relativas a una
// moneda base común (USD).

export const MONEDAS_DESTINO = Object.freeze(['USD', 'EUR', 'MXN', 'ARS', 'COP', 'CLP', 'PEN', 'BRL', 'GBP', 'JPY']);

// Convierte un monto en minor de la moneda origen a minor de la moneda destino.
// Devuelve null si no hace falta convertir (misma moneda), si el monto no es válido o si falta una tasa.
export function convertirMinor({ minor, origen, destino, valores, decimalesOrigen, decimalesDestino }) {
  if (!valores || !origen || !destino || origen === destino) return null;
  if (typeof minor !== 'number' || !(minor > 0)) return null;
  const tasaOrigen = valores[origen];
  const tasaDestino = valores[destino];
  if (!(tasaOrigen > 0) || !(tasaDestino > 0)) return null;
  const monto = minor / 10 ** decimalesOrigen;
  return Math.round(monto * (tasaDestino / tasaOrigen) * 10 ** decimalesDestino);
}
