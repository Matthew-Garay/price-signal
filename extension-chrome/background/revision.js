// Price Signal · background/revision.js
// Revisión de un producto: lee cada tienda, aplica la lectura al historial (con la regla de la caída grande que
// se confirma en la siguiente revisión), evalúa las alertas y programa la próxima revisión.
//
// Este módulo no toca el navegador. Todo lo que necesita llega en "deps" (lo arma el service worker):
//   leerProductos() / guardarProductos(lista)  -> almacenamiento
//   leerAjustes()                              -> ajustes generales
//   tienePermiso(url)                          -> bool (permiso del sitio)
//   permitidoPorRobots(url)                    -> bool (robots.txt)
//   descargar(url)                             -> { html, muro } | { bloqueado, motivo } | { error, motivo }
//   leerHtml(html, tienda, moneda, opciones)   -> lectura de extraccion/cascada (sin DOM vivo)
//   leerEnVentana(tienda, moneda, opciones)    -> lectura en ventana minimizada (JavaScript)
//   leerEnPestana(tabId, tienda, moneda, opciones) -> lectura de una pestaña abierta
//   opciones.usarIa: true solo en lecturas que pide la persona (agregar, revisar ahora). Las automáticas no usan IA.
//   emitir(producto, alertas)                  -> envía las alertas (navegador y canales)
//   ahora() / aleatorio()                      -> reloj y azar (inyectables para pruebas)

import { agregarLectura, recortarHistorial, CENTINELA_SIN_STOCK, DIAS_CONSERVADOS, MS_MINUTO } from '../datos/historial.js';
import { INTERVALO } from '../datos/almacen.js';
import { decimalesDe } from '../extraccion/moneda.js';
import { evaluarAlertas, precioMasBajo, minimoHistorico } from './alertas.js';

// Fuentes que pueden actualizar el historial sin que el usuario mire la página.
export const NIVELES_CONFIABLES = new Set(['json-ld', 'microdatos', 'opengraph', 'anclaje']);
export const LOTE_VENCIDOS = 5;
export const UMBRAL_CAIDA_ABRUPTA = 0.7;      // caída mayor a 70 % frente al último precio válido
export const TOLERANCIA_CONFIRMACION = 0.1;   // la segunda lectura debe quedar a ±10 % de la sospechosa

const esPrecioPositivo = (precio) => typeof precio === 'number' && precio > 0;
const acotar = (valor, minimo, maximo) => Math.min(maximo, Math.max(minimo, valor));
const numero = (valor, defecto) => (Number.isFinite(Number(valor)) && valor !== '' && valor !== null ? Number(valor) : defecto);

// ---------- Montos: de texto o número a unidad mínima ----------

// Valor en unidades mayores a unidad mínima de la moneda. Vacío o no válido = null.
export function aMinor(valor, moneda, permitirCero = false) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const mayor = Number(valor);
  if (!Number.isFinite(mayor) || mayor < 0 || (mayor === 0 && !permitirCero)) return null;
  return Math.round(mayor * 10 ** decimalesDe(moneda));
}

// Precio objetivo: solo positivo.
export function objetivoAMinor(valor, moneda) {
  const mayor = numero(valor, NaN);
  if (!Number.isFinite(mayor) || mayor <= 0) return null;
  return Math.round(mayor * 10 ** decimalesDe(moneda));
}

// Si la moneda aún no se conoce, los importes se guardan en unidades mayores y se convierten cuando llega la
// moneda. Así CLP y JPY (sin decimales) no quedan multiplicados por 100.
export function asignarMontos(producto, cambios) {
  const claves = ['objetivo', 'envio', 'impuestos'].filter((clave) => clave in cambios);
  if (claves.length === 0) return;
  if (!producto.moneda) {
    producto.montosPendientes = {
      ...(producto.montosPendientes ?? {}),
      ...Object.fromEntries(claves.map((clave) => [clave, cambios[clave]])),
    };
    return;
  }
  if (claves.includes('objetivo')) {
    producto.objetivo = aMinor(cambios.objetivo, producto.moneda);
    producto.activos = {};
  }
  if (claves.includes('envio')) producto.envio = aMinor(cambios.envio, producto.moneda, true) ?? 0;
  if (claves.includes('impuestos')) producto.impuestos = aMinor(cambios.impuestos, producto.moneda, true) ?? 0;
}

export function resolverMontosPendientes(producto) {
  if (!producto.moneda || !producto.montosPendientes) return;
  const pendientes = producto.montosPendientes;
  delete producto.montosPendientes;
  asignarMontos(producto, pendientes);
}

// ---------- Palabras clave ----------

export function normalizarTexto(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// El nombre de la página debe contener todas las palabras obligatorias y ninguna excluida (sin acentos ni mayúsculas).
export function cumpleKeywords(nombre, producto) {
  const texto = normalizarTexto(nombre);
  if (!texto) return true;
  const obligatorias = (producto.kwOblig ?? []).map(normalizarTexto);
  const excluidas = (producto.kwExcl ?? []).map(normalizarTexto);
  return obligatorias.every((palabra) => texto.includes(palabra)) && !excluidas.some((palabra) => texto.includes(palabra));
}

// ---------- Decisión sobre una lectura ----------

// Una caída mayor a 70 % no se acepta hasta que una segunda lectura quede a ±10 % de la sospechosa.
// Devuelve { accion: 'aceptar' | 'confirmar' | 'por_verificar', pendiente, motivo }.
export function evaluarLectura(serie, nuevo, pendiente = null) {
  if (nuevo === CENTINELA_SIN_STOCK) return { accion: 'aceptar', pendiente: null, motivo: 'sin stock' };
  if (esPrecioPositivo(pendiente?.p) && esPrecioPositivo(nuevo) && Math.abs(nuevo - pendiente.p) <= pendiente.p * TOLERANCIA_CONFIRMACION) {
    return { accion: 'confirmar', pendiente: null, motivo: 'una segunda lectura confirma la caída' };
  }
  const previo = serie.map(([, precio]) => precio).filter(esPrecioPositivo).pop();
  if (esPrecioPositivo(previo) && esPrecioPositivo(nuevo) && nuevo <= previo * (1 - UMBRAL_CAIDA_ABRUPTA)) {
    return { accion: 'por_verificar', pendiente: { p: nuevo }, motivo: 'caída mayor a 70 %: se confirma en la siguiente revisión' };
  }
  return { accion: 'aceptar', pendiente: null, motivo: 'lectura normal' };
}

// Aplica una lectura a una tienda. Mutan producto y tienda; no guardan nada.
export function aplicarLectura(producto, tienda, lectura, t) {
  if (!lectura.ok) {
    tienda.estado = lectura.bloqueado ? 'bloqueado' : 'sin precio';
    // El detalle dice por qué falló el último recurso (por ejemplo, la IA), si lo hubo.
    tienda.motivo = [lectura.motivo ?? 'No se encontró un precio.', lectura.detalle].filter(Boolean).join(': ');
    return;
  }
  const { precio } = lectura;
  // Un precio que no aparece en el texto visible no se guarda: podría ser de otro producto o una cuota.
  if (!lectura.validado) {
    tienda.estado = 'sin verificar';
    tienda.motivo = 'El precio no aparece en el texto visible de la página; no se guarda.';
    return;
  }
  if (producto.moneda && precio.moneda && precio.moneda !== producto.moneda) {
    tienda.estado = 'moneda distinta';
    tienda.motivo = `Esta tienda cobra en ${precio.moneda}, no en ${producto.moneda}.`;
    return;
  }
  if (!producto.moneda && precio.moneda) producto.moneda = precio.moneda;
  resolverMontosPendientes(producto);
  if (!cumpleKeywords(lectura.datos?.nombre ?? '', producto)) {
    tienda.estado = 'sin coincidencia';
    tienda.motivo = 'El nombre de la página no cumple las palabras clave del producto.';
    return;
  }
  if (!producto.identificador && lectura.datos?.identificador) producto.identificador = lectura.datos.identificador;

  const decision = evaluarLectura(tienda.serie, precio.minor, tienda.pendiente);
  if (decision.accion === 'por_verificar') {
    tienda.pendiente = decision.pendiente;
    tienda.estado = 'por verificar';
    tienda.motivo = 'Cambio muy grande: se confirma en la siguiente revisión.';
    return;
  }
  tienda.pendiente = null;
  tienda.serie = recortarHistorial(agregarLectura(tienda.serie, t, precio.minor), t, DIAS_CONSERVADOS);
  tienda.ultimo = {
    minor: precio.minor,
    disponible: lectura.disponible ?? null,
    validado: lectura.validado === true,
    nivel: lectura.nivel,
    t,
  };
  tienda.estado = 'ok';
  tienda.motivo = '';
  if (!producto.nombre && lectura.datos?.nombre) producto.nombre = lectura.datos.nombre;
}

// ---------- Revisión de una tienda ----------

// opciones: { tiendaId?, tabId?, soloConfiables? }. Con tabId, la lectura sale de esa pestaña abierta.
// Devuelve la URL de la imagen que trajo la lectura (o null).
export async function revisarTienda(producto, tienda, t, ajustes, opciones, deps) {
  tienda.host = new URL(tienda.url).host;
  try {
    if (!(await deps.tienePermiso(tienda.url))) {
      tienda.estado = 'sin permiso';
      tienda.motivo = `Falta permiso para leer ${tienda.host}.`;
      return null;
    }
    if (!(await deps.permitidoPorRobots(tienda.url))) {
      tienda.estado = 'bloqueado';
      tienda.motivo = 'robots.txt no permite leer esta página.';
      return null;
    }
    if (opciones.tabId !== undefined) {
      const lectura = await deps.leerEnPestana(opciones.tabId, tienda, producto.moneda, { usarIa: opciones.usarIa === true });
      // En lectura automática, una lectura sin fuente confiable no cambia el estado de la tienda.
      if (opciones.soloConfiables && !NIVELES_CONFIABLES.has(lectura.nivel)) return null;
      aplicarLectura(producto, tienda, lectura, t);
      return lectura.ok ? lectura.datos?.imagen || null : null;
    }
    const descarga = await deps.descargar(tienda.url);
    if (descarga.bloqueado) {
      tienda.estado = 'bloqueado';
      tienda.motivo = descarga.motivo;
      return null;
    }
    if (descarga.error) {
      tienda.estado = 'error';
      tienda.motivo = descarga.motivo;
      return null;
    }
    const lecturaOpciones = { usarIa: opciones.usarIa === true };
    let lectura = await deps.leerHtml(descarga.html, tienda, producto.moneda, lecturaOpciones);
    // Solo se abre la ventana si el HTML no dio un precio validado. Algunas páginas lo pintan con JavaScript.
    if ((!lectura.ok || !lectura.validado) && !lectura.bloqueado && ajustes.escalarJs) {
      lectura = await deps.leerEnVentana(tienda, producto.moneda, lecturaOpciones);
    }
    // Si la tienda redirigió a un muro de inicio de sesión o CAPTCHA y la ventana tampoco dio precio, queda bloqueada.
    if (!lectura.ok && descarga.muro) {
      lectura = { ok: false, bloqueado: true, motivo: 'La tienda pidió iniciar sesión o verificación; sin eso no muestra el precio.' };
    }
    aplicarLectura(producto, tienda, lectura, t);
    return lectura.ok ? lectura.datos?.imagen || null : null;
  } catch {
    tienda.estado = 'error';
    tienda.motivo = 'Error inesperado al leer la página.';
    return null;
  }
}

// ---------- Programación y revisión de un producto ----------

// Próxima revisión: el intervalo del producto (o el global) con un 0 a 10 % de variación para no coincidir siempre.
export function programarSiguiente(producto, ajustes, t, aleatorio = Math.random) {
  const base = acotar(producto.intervaloMin ?? ajustes.intervaloMin, INTERVALO.min, INTERVALO.max);
  producto.proximaRevision = t + base * MS_MINUTO * (1 + aleatorio() * 0.1);
}

// Revisa un producto completo (o solo una tienda, si opciones.tiendaId viene). Las llamadas deben ir en la cola.
export async function revisarProducto(id, opciones = {}, deps) {
  const productos = await deps.leerProductos();
  const indice = productos.findIndex((p) => p.id === id);
  if (indice < 0) return { ok: false, motivo: 'Producto no encontrado.' };
  const producto = productos[indice];
  const ajustes = await deps.leerAjustes();
  const t = deps.ahora();

  const masBaratoAntes = precioMasBajo(producto);
  const antes = {
    minimo: minimoHistorico(producto),
    actual: masBaratoAntes?.ultimo.minor ?? null,
    sinStockIds: new Set(producto.tiendas.filter((x) => x.ultimo?.minor === CENTINELA_SIN_STOCK).map((x) => x.id)),
    imagenCambio: false,
  };

  let imagenPrincipal = null;
  for (const [i, tienda] of producto.tiendas.entries()) {
    if (opciones.tiendaId !== undefined && tienda.id !== opciones.tiendaId) continue;
    const imagen = await revisarTienda(producto, tienda, t, ajustes, opciones, deps);
    if (i === 0) imagenPrincipal = imagen;
  }
  antes.imagenCambio = Boolean(imagenPrincipal && producto.imagen && imagenPrincipal !== producto.imagen);
  if (imagenPrincipal && (!producto.imagen || antes.imagenCambio)) producto.imagen = imagenPrincipal;

  const despues = precioMasBajo(producto)?.ultimo.minor ?? null;
  if (despues !== null && antes.actual !== null && despues !== antes.actual) {
    producto.cambio = { tipo: despues < antes.actual ? 'bajo' : 'subio', t };
    producto.visto = false;
  }
  const alertas = evaluarAlertas(producto, antes, ajustes, t);
  programarSiguiente(producto, ajustes, t, deps.aleatorio);
  producto.actualizado = t;
  productos[indice] = producto;
  await deps.guardarProductos(productos);
  if (alertas.length > 0) await deps.emitir(producto, alertas);
  return { ok: true, producto };
}

// Revisa los productos vencidos, de más atrasado a menos, sin pasar de LOTE_VENCIDOS por ejecución.
export async function revisarVencidos(deps) {
  const ahoraMs = deps.ahora();
  const vencidos = (await deps.leerProductos())
    .filter((p) => (p.proximaRevision ?? 0) <= ahoraMs)
    .sort((a, b) => (a.proximaRevision ?? 0) - (b.proximaRevision ?? 0))
    .slice(0, LOTE_VENCIDOS);
  for (const producto of vencidos) await revisarProducto(producto.id, {}, deps);
  return vencidos.length;
}
