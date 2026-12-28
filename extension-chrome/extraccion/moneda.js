// Price Signal · extraccion/moneda.js
// Lee montos escritos en texto ("1.299,99 €", "$1,299.99", "MX$ 4 699", "¥12,800", "S/ 120.50") y los convierte
// a enteros en la unidad mínima de su moneda: centavos en MXN, USD, EUR…; yenes en JPY.
// Módulo ES puro: no usa el DOM, la red ni el almacenamiento.
//
// Un precio es { minor, moneda, decimales }, con minor entero y mayor que 0. Los centinelas (sin stock, -1)
// no pasan por aquí: los decide extraccion/estructurados.js.

export const DECIMALES_POR_MONEDA = Object.freeze({
  MXN: 2, USD: 2, EUR: 2, GBP: 2, ARS: 2, COP: 2, PEN: 2, BRL: 2,
  JPY: 0, KRW: 0, CLP: 0,
});

// El orden importa: "MX$" se revisa antes que cualquier otro símbolo. Un "$" a secas no decide la moneda.
const SIMBOLOS = Object.freeze([
  [/\bMX\$|\bMXN\b/i, 'MXN'],
  [/\bUS\$|\bUSD\b/i, 'USD'],
  [/\bAR\$|\bARS\b/i, 'ARS'],
  [/\bCO\$|\bCOP\b/i, 'COP'],
  [/\bR\$|\bBRL\b/i, 'BRL'],
  [/\bS\/|\bPEN\b/i, 'PEN'],
  [/€|\bEUR\b/i, 'EUR'],
  [/£|\bGBP\b/i, 'GBP'],
  [/¥|\bJPY\b/i, 'JPY'],
  [/₩|\bKRW\b/i, 'KRW'],
  [/\bCLP\b/i, 'CLP'],
]);

// Un número con separadores de miles (espacio, punto, coma, apóstrofo o espacio fino) o un decimal.
export const NUMERO = /\d{1,3}(?:[ .,'\u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/;

export function decimalesDe(moneda) {
  return DECIMALES_POR_MONEDA[moneda] ?? 2;
}

// Moneda indicada en el texto por símbolo o código. null si no hay ninguna pista clara.
export function monedaDeTexto(texto) {
  for (const [patron, codigo] of SIMBOLOS) {
    if (patron.test(texto)) return codigo;
  }
  return null;
}

// Decide qué separador es decimal. "1,299.50", "1.299,50", "1 299,50", "12,800" (yenes), "4,699" (pesos): el
// separador es decimal solo si aparece una vez, es el último, tiene 1 o 2 cifras después y la moneda admite
// decimales.
export function interpretarNumero(token, decimales) {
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

// Expresión regular nueva en cada llamada, para no compartir el estado de lastIndex entre búsquedas.
export function numeroGlobal() {
  return new RegExp(NUMERO.source, 'g');
}

// Convierte texto o número en { minor, moneda, decimales }. Devuelve null si no hay un monto positivo.
// monedaPorDefecto se usa cuando el texto no trae moneda; una moneda desconocida se trata como null.
export function parseMoneda(entrada, monedaPorDefecto = null) {
  const porDefecto = DECIMALES_POR_MONEDA[monedaPorDefecto] !== undefined ? monedaPorDefecto : null;
  if (typeof entrada === 'number') {
    if (!Number.isFinite(entrada) || entrada <= 0) return null;
    const decimales = decimalesDe(porDefecto);
    return { minor: Math.round(entrada * 10 ** decimales), moneda: porDefecto, decimales };
  }
  const texto = String(entrada ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) return null;
  const coincidencia = texto.match(NUMERO);
  if (!coincidencia) return null;
  const moneda = monedaDeTexto(texto) ?? porDefecto;
  const decimales = decimalesDe(moneda);
  const valor = interpretarNumero(coincidencia[0], decimales);
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return { minor: Math.round(valor * 10 ** decimales), moneda, decimales };
}

// Pasa un entero en unidad mínima a texto con el número de decimales de la moneda ("12999" MXN -> "129.99").
export function aTexto(minor, moneda) {
  const decimales = decimalesDe(moneda);
  return (minor / 10 ** decimales).toFixed(decimales);
}
