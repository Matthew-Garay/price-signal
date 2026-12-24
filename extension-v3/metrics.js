// Price Signal · metrics.js (Fase 1)
// Historial comprimido por cambios y métricas. Sirve como script clásico y como módulo importado; expone
// globalThis.PPMetrics.
//
// Formato de serie: [[tMin, precioMinor], ...] en orden de tiempo, donde tMin son minutos desde la época.
// Solo se guarda un punto cuando el precio cambia (estilo Keepa). Un precio de -1 es "sin stock" y no entra en
// los cálculos de precio.

(function (raiz) {
  'use strict';

  const MS_MINUTO = 60 * 1000;
  const MS_DIA = 24 * 60 * MS_MINUTO;
  const CENTINELA_SIN_STOCK = -1;
  const UMBRAL_CAIDA_ABRUPTA = 0.7;   // caída mayor a 70 % frente al último precio válido
  const TOLERANCIA_CONFIRMACION = 0.1; // la segunda lectura debe quedar a ±10 % de la sospechosa

  const valido = (p) => typeof p === 'number' && p > 0;

  // Agrega una lectura solo si cambia el precio. Devuelve una serie nueva (no modifica la original).
  function agregarLectura(serie, tMs, precio) {
    const tMin = Math.floor(tMs / MS_MINUTO);
    const ultimo = serie[serie.length - 1];
    if (ultimo && ultimo[1] === precio) return serie;
    if (ultimo && ultimo[0] === tMin) return [...serie.slice(0, -1), [tMin, precio]];
    return [...serie, [tMin, precio]];
  }

  // Valor en un instante (forward fill): el último punto anterior o igual a ese instante. undefined si no hay.
  function valorEn(serie, tMs) {
    let encontrado;
    for (const [tMin, precio] of serie) {
      if (tMin * MS_MINUTO > tMs) break;
      encontrado = precio;
    }
    return encontrado;
  }

  function minimoHistorico(serie) {
    const validos = serie.map(([, p]) => p).filter(valido);
    return validos.length ? Math.min(...validos) : null;
  }

  function maximoHistorico(serie) {
    const validos = serie.map(([, p]) => p).filter(valido);
    return validos.length ? Math.max(...validos) : null;
  }

  // Referencia Omnibus de 30 días: mínimo válido dentro de [t - 30 d, t], excluyendo la lectura actual (la
  // caída que se evalúa). Incluye el precio que estaba vigente al inicio de la ventana (forward fill).
  function omnibus30d(serie, ahoraMs) {
    if (serie.length < 2) return null;
    const inicio = ahoraMs - 30 * MS_DIA;
    const previos = serie.slice(0, -1);
    const candidatos = [];
    const vigenteAlInicio = valorEn(previos, inicio);
    if (vigenteAlInicio !== undefined) candidatos.push(vigenteAlInicio);
    for (const [tMin, precio] of previos) {
      if (tMin * MS_MINUTO >= inicio) candidatos.push(precio);
    }
    const validos = candidatos.filter(valido);
    return validos.length ? Math.min(...validos) : null;
  }

  // Promedio ponderado por tiempo: remuestreo diario con forward fill. dias = null usa todo el historial.
  function promedioDiario(serie, ahoraMs, dias = null) {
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
      if (valido(precio)) {
        suma += precio;
        muestras += 1;
      }
    }
    return muestras ? Math.round(suma / muestras) : null;
  }

  // Métricas para mostrar en la tarjeta. opciones: { objetivo, envio, impuestos } en la unidad mínima.
  function estadisticas(serie, ahoraMs, opciones = {}) {
    const { objetivo = null, envio = 0, impuestos = 0 } = opciones;
    const actual = serie.length ? serie[serie.length - 1][1] : null;
    const previoValido = serie.slice(0, -1).map(([, p]) => p).filter(valido).pop() ?? null;
    const minimo = minimoHistorico(serie);
    const maximo = maximoHistorico(serie);
    const actualValido = valido(actual);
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

  // Decide qué hacer con una lectura nueva. Una caída mayor a 70 % no se acepta hasta que una segunda lectura
  // quede a ±10 % de la sospechosa. Devuelve { accion: 'aceptar' | 'confirmar' | 'por_verificar', pendiente }.
  function evaluarLectura(serie, nuevo, pendiente = null) {
    if (nuevo === CENTINELA_SIN_STOCK) return { accion: 'aceptar', pendiente: null, motivo: 'sin stock' };
    if (valido(pendiente?.p) && valido(nuevo) && Math.abs(nuevo - pendiente.p) <= pendiente.p * TOLERANCIA_CONFIRMACION) {
      return { accion: 'confirmar', pendiente: null, motivo: 'una segunda lectura confirma la caída' };
    }
    const previo = serie.map(([, p]) => p).filter(valido).pop();
    if (valido(previo) && valido(nuevo) && nuevo <= previo * (1 - UMBRAL_CAIDA_ABRUPTA)) {
      return { accion: 'por_verificar', pendiente: { p: nuevo }, motivo: 'caída mayor a 70 %: se confirma en la siguiente revisión' };
    }
    return { accion: 'aceptar', pendiente: null, motivo: 'lectura normal' };
  }

  // Recorta el historial a los últimos `dias`, conservando el precio que estaba vigente al inicio de la ventana.
  function recortarHistorial(serie, ahoraMs, dias = 400) {
    const corte = ahoraMs - dias * MS_DIA;
    const vigente = valorEn(serie, corte);
    const dentro = serie.filter(([tMin]) => tMin * MS_MINUTO >= corte);
    if (vigente === undefined) return dentro;
    return [[Math.floor(corte / MS_MINUTO), vigente], ...dentro];
  }

  // Exporta la serie a CSV (fecha ISO y precio con los decimales de la moneda). Sin cabecera de BOM.
  function exportarCsv(serie, decimales = 2) {
    const filas = ['fecha,precio'];
    for (const [tMin, precio] of serie) {
      const fecha = new Date(tMin * MS_MINUTO).toISOString();
      const texto = precio === CENTINELA_SIN_STOCK ? 'sin stock' : (precio / 10 ** decimales).toFixed(decimales);
      filas.push(`${fecha},${texto}`);
    }
    return filas.join('\n');
  }

  raiz.PPMetrics = {
    CENTINELA_SIN_STOCK,
    UMBRAL_CAIDA_ABRUPTA,
    agregarLectura,
    valorEn,
    minimoHistorico,
    maximoHistorico,
    omnibus30d,
    promedioDiario,
    estadisticas,
    evaluarLectura,
    recortarHistorial,
    exportarCsv,
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
