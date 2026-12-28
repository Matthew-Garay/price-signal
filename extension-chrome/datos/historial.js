// Price Signal · datos/historial.js
// Historial comprimido por cambios de precio, y consultas sobre él. Módulo ES puro (sin DOM ni almacenamiento).
//
// Serie: [[tMin, precioMinor], ...] en orden de tiempo, con tMin en minutos desde la época.
// Solo se guarda un punto cuando el precio cambia (estilo Keepa). CENTINELA_SIN_STOCK (-1) significa sin stock:
// se guarda, pero no entra en mínimos, máximos ni promedios.

export const MS_MINUTO = 60 * 1000;
export const MS_DIA = 24 * 60 * MS_MINUTO;
export const CENTINELA_SIN_STOCK = -1;
export const DIAS_CONSERVADOS = 400;

const esPrecioPositivo = (precio) => typeof precio === 'number' && precio > 0;

// Un precio que puede entrar al historial: entero positivo o el centinela de sin stock.
export function esPrecioAceptable(precio) {
  return precio === CENTINELA_SIN_STOCK || (Number.isInteger(precio) && precio > 0);
}

// Agrega una lectura solo si cambia el precio. Si ya hay un punto en el mismo minuto, lo reemplaza, y si el
// reemplazo deja dos puntos iguales seguidos, quita el sobrante. Nunca modifica la serie recibida.
export function agregarLectura(serie, tMs, precio) {
  if (!Number.isFinite(tMs) || !esPrecioAceptable(precio)) return serie;
  const tMin = Math.floor(tMs / MS_MINUTO);
  const ultimo = serie[serie.length - 1];
  if (ultimo && ultimo[1] === precio) return serie;
  if (ultimo && ultimo[0] === tMin) {
    const base = serie.slice(0, -1);
    const anterior = base[base.length - 1];
    return anterior && anterior[1] === precio ? base : [...base, [tMin, precio]];
  }
  return [...serie, [tMin, precio]];
}

// Compacta lecturas sueltas [{ tMs, precio }] (en cualquier orden) en una serie de cambios.
export function compactarLecturas(lecturas) {
  const ordenadas = [...lecturas].sort((a, b) => a.tMs - b.tMs);
  return ordenadas.reduce((serie, { tMs, precio }) => agregarLectura(serie, tMs, precio), []);
}

// Valor vigente en un instante (forward fill): el último punto anterior o igual a ese instante.
// Devuelve undefined si la serie aún no tenía ningún punto.
export function valorEn(serie, tMs) {
  let encontrado;
  for (const [tMin, precio] of serie) {
    if (tMin * MS_MINUTO > tMs) break;
    encontrado = precio;
  }
  return encontrado;
}

export function minimoHistorico(serie) {
  const validos = serie.map(([, precio]) => precio).filter(esPrecioPositivo);
  return validos.length ? Math.min(...validos) : null;
}

export function maximoHistorico(serie) {
  const validos = serie.map(([, precio]) => precio).filter(esPrecioPositivo);
  return validos.length ? Math.max(...validos) : null;
}

// Promedio ponderado por tiempo, con muestras diarias y forward fill. dias = null usa todo el historial.
export function promedioDiario(serie, ahoraMs, dias = null) {
  if (!serie.length) return null;
  const inicioSerie = serie[0][0] * MS_MINUTO;
  const inicio = dias ? Math.max(inicioSerie, ahoraMs - dias * MS_DIA) : inicioSerie;
  const instantes = [];
  for (let t = inicio; t <= ahoraMs; t += MS_DIA) instantes.push(t);
  if (instantes[instantes.length - 1] !== ahoraMs) instantes.push(ahoraMs);
  let suma = 0;
  let muestras = 0;
  for (const t of instantes) {
    const precio = valorEn(serie, t);
    if (esPrecioPositivo(precio)) {
      suma += precio;
      muestras += 1;
    }
  }
  return muestras ? Math.round(suma / muestras) : null;
}

// Recorta el historial a los últimos `dias`, conservando el precio que estaba vigente al inicio de la ventana.
export function recortarHistorial(serie, ahoraMs, dias = DIAS_CONSERVADOS) {
  const corte = ahoraMs - dias * MS_DIA;
  const vigente = valorEn(serie, corte);
  const dentro = serie.filter(([tMin]) => tMin * MS_MINUTO >= corte);
  if (vigente === undefined) return dentro;
  return [[Math.floor(corte / MS_MINUTO), vigente], ...dentro];
}

// Referencia Omnibus de 30 días: el mínimo dentro de [t - 30 d, t], sin contar la lectura actual (la caída que se
// evalúa). Incluye el precio vigente al inicio de la ventana.
export function omnibus30d(serie, ahoraMs) {
  if (serie.length < 2) return null;
  const inicio = ahoraMs - 30 * MS_DIA;
  const previos = serie.slice(0, -1);
  const candidatos = [];
  const vigenteAlInicio = valorEn(previos, inicio);
  if (vigenteAlInicio !== undefined) candidatos.push(vigenteAlInicio);
  for (const [tMin, precio] of previos) {
    if (tMin * MS_MINUTO >= inicio) candidatos.push(precio);
  }
  const validos = candidatos.filter(esPrecioPositivo);
  return validos.length ? Math.min(...validos) : null;
}

// Métricas para la tarjeta de un producto. opciones: { objetivo, envio, impuestos } en unidad mínima.
export function estadisticas(serie, ahoraMs, opciones = {}) {
  const { objetivo = null, envio = 0, impuestos = 0 } = opciones;
  const actual = serie.length ? serie[serie.length - 1][1] : null;
  const previoValido = serie.slice(0, -1).map(([, precio]) => precio).filter(esPrecioPositivo).pop() ?? null;
  const minimo = minimoHistorico(serie);
  const maximo = maximoHistorico(serie);
  const actualValido = esPrecioPositivo(actual);
  return {
    actual,
    sinStock: actual === CENTINELA_SIN_STOCK,
    minimo,
    maximo,
    deltaPct: actualValido && previoValido ? Math.round(((actual - previoValido) / previoValido) * 1000) / 10 : null,
    posicion: actualValido && minimo !== null && maximo > minimo
      ? Math.round(((actual - minimo) / (maximo - minimo)) * 100) : null,
    costoTotal: actualValido ? actual + envio + impuestos : null,
    enOferta: actualValido && objetivo !== null && actual <= objetivo,
    omnibus30d: omnibus30d(serie, ahoraMs),
    promedio30d: promedioDiario(serie, ahoraMs, 30),
    promedio90d: promedioDiario(serie, ahoraMs, 90),
    promedio1a: promedioDiario(serie, ahoraMs, 365),
    promedioTodo: promedioDiario(serie, ahoraMs, null),
  };
}
