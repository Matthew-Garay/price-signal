// Price Signal · datos/metricas.js
// Cifras de la watchlist para la pestaña de métricas. Funciones puras: reciben los productos y devuelven números.
// Solo usan las lecturas guardadas en este equipo; no hacen peticiones.
//
// Decisiones:
//  - La ventana de movimiento compara la última lectura válida con la última lectura anterior a la ventana. Si no
//    hay ninguna anterior, usa la primera dentro de la ventana. Así un producto revisado hace una semana sí cuenta.
//  - Las lecturas sin stock (-1) y los precios no positivos no cuentan como precio.
//  - Un cambio menor a 0,005 % se cuenta como "sin cambio": evita que el redondeo mueva un producto de grupo.

import { MS_DIA, MS_MINUTO } from './historial.js';

export const VENTANA_DIAS = 30;
const TOP_BAJAS = 5;
const UMBRAL_SIN_CAMBIO = 0.005;

// Movimiento de una tienda dentro de la ventana. Null si no hay dos lecturas válidas que comparar.
export function movimientoDeTienda(tienda, ahora = Date.now(), dias = VENTANA_DIAS) {
  const validas = (tienda.serie ?? []).filter(([, valor]) => Number.isFinite(valor) && valor > 0);
  if (validas.length < 2) return null;
  const inicioMin = (ahora - dias * MS_DIA) / MS_MINUTO;
  const [tActual, actual] = validas[validas.length - 1];
  const base = [...validas].reverse().find(([t]) => t < inicioMin) ?? validas.find(([t]) => t >= inicioMin);
  if (!base || base[0] === tActual) return null;
  return { base: base[1], actual, porcentaje: ((actual - base[1]) / base[1]) * 100 };
}

// Resumen para la pestaña de métricas: cuántas tiendas hay en cada estado, cuántas subieron, bajaron o no cambiaron,
// y las bajadas más grandes de la ventana.
export function resumenMetricas(productos, ahora = Date.now(), dias = VENTANA_DIAS) {
  const estados = new Map();
  const movimiento = { subio: 0, bajo: 0, igual: 0, sinDatos: 0 };
  const bajas = [];
  let tiendas = 0;
  for (const producto of productos) {
    for (const tienda of producto.tiendas ?? []) {
      tiendas += 1;
      const estado = tienda.estado ?? 'sin verificar';
      estados.set(estado, (estados.get(estado) ?? 0) + 1);
      const mov = movimientoDeTienda(tienda, ahora, dias);
      if (!mov) {
        movimiento.sinDatos += 1;
      } else if (Math.abs(mov.porcentaje) < UMBRAL_SIN_CAMBIO) {
        movimiento.igual += 1;
      } else if (mov.porcentaje > 0) {
        movimiento.subio += 1;
      } else {
        movimiento.bajo += 1;
        bajas.push({ nombre: producto.nombre, host: tienda.host ?? '', moneda: producto.moneda ?? null, ...mov });
      }
    }
  }
  bajas.sort((a, b) => a.porcentaje - b.porcentaje);
  return {
    dias,
    productos: productos.length,
    tiendas,
    estados: [...estados].map(([estado, cuenta]) => ({ estado, cuenta })).sort((a, b) => b.cuenta - a.cuenta),
    movimiento,
    bajas: bajas.slice(0, TOP_BAJAS),
  };
}
