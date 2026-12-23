// Service worker: cada 60 minutos lee precios.json desde GitHub, guarda el resultado
// para el popup y avisa de las ofertas nuevas sin repetir el mismo precio.

const ALARMA = 'revisar-precios';
const MINUTOS = 60;
const PREFIJO_NOTIFICACION = 'oferta:';

const formato = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

// Solo se abren enlaces https; el resto se ignora.
function urlSegura(texto) {
  try {
    const url = new URL(texto);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

async function asegurarAlarma() {
  const existente = await chrome.alarms.get(ALARMA);
  if (!existente) await chrome.alarms.create(ALARMA, { delayInMinutes: 1, periodInMinutes: MINUTOS });
}

function mensajeDeError(error) {
  if (error instanceof SyntaxError) return 'El archivo no es JSON válido.';
  if (error instanceof TypeError) return 'Sin conexión o GitHub no respondió.';
  return error?.message || 'Error desconocido.';
}

async function descargarPrecios(urlPrecios) {
  const url = new URL(urlPrecios);
  url.searchParams.set('_', String(Date.now())); // evita la copia en caché de GitHub
  const respuesta = await fetch(url, { cache: 'no-store' });
  if (respuesta.status === 404) {
    throw new Error('No se encontró precios.json (404). Revisa la URL y que el repositorio sea público.');
  }
  if (!respuesta.ok) throw new Error(`GitHub respondió ${respuesta.status}.`);
  const datos = await respuesta.json();
  if (!datos || !Array.isArray(datos.productos)) throw new Error('El archivo no tiene el formato esperado.');
  return datos;
}

// Avisa cuando un producto entra en oferta o baja de precio dentro de la oferta.
// Si sale de oferta se olvida su precio, y al volver a entrar se avisa de nuevo.
async function notificarOfertas(productos) {
  const { notificados = {} } = await chrome.storage.local.get('notificados');
  const siguiente = {};

  for (const p of productos) {
    if (!p || typeof p.id !== 'string') continue;
    const precio = Number(p.mejor_precio);
    if (!p.en_oferta || p.mejor_precio === null || !Number.isFinite(precio)) continue;

    const previo = notificados[p.id];
    siguiente[p.id] = previo === undefined ? precio : Math.min(previo, precio);
    if (previo !== undefined && precio >= previo) continue; // ya se avisó de este precio o de uno menor

    try {
      await chrome.notifications.create(PREFIJO_NOTIFICACION + p.id, {
        type: 'basic',
        iconUrl: 'icon.png',
        title: '¡Oferta encontrada!',
        message: `${p.nombre}\n${formato.format(precio)} en ${p.tienda || 'tienda'} · objetivo ${formato.format(Number(p.precio_objetivo) || 0)}`,
        priority: 2,
      });
    } catch (error) {
      console.warn('No se pudo mostrar la notificación', error);
    }
  }

  await chrome.storage.local.set({ notificados: siguiente });
}

async function revisar() {
  const { urlPrecios = '', estado: anterior = {} } = await chrome.storage.local.get(['urlPrecios', 'estado']);
  if (!urlPrecios) {
    const error = 'Pega la URL raw de tu precios.json en Configuración.';
    await chrome.storage.local.set({ estado: { ...anterior, error, revisadoEn: Date.now() } });
    return { ok: false, error };
  }

  try {
    const datos = await descargarPrecios(urlPrecios);
    // Primero se guarda el estado: el clic en la notificación busca ahí la URL del producto.
    await chrome.storage.local.set({ estado: { datos, error: '', revisadoEn: Date.now() } });
    await notificarOfertas(datos.productos);
    return { ok: true };
  } catch (error) {
    const mensaje = mensajeDeError(error);
    // Se conservan los últimos datos buenos para que el popup los siga mostrando.
    await chrome.storage.local.set({ estado: { ...anterior, error: mensaje, revisadoEn: Date.now() } });
    return { ok: false, error: mensaje };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  asegurarAlarma();
  revisar();
});
chrome.runtime.onStartup.addListener(asegurarAlarma);
asegurarAlarma(); // por si Chrome borró la alarma

chrome.alarms.onAlarm.addListener((alarma) => {
  if (alarma.name === ALARMA) revisar();
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith(PREFIJO_NOTIFICACION)) return;
  try {
    const { estado } = await chrome.storage.local.get('estado');
    const producto = estado?.datos?.productos?.find((p) => p?.id === id.slice(PREFIJO_NOTIFICACION.length));
    const url = urlSegura(producto?.url);
    if (url) await chrome.tabs.create({ url });
  } catch (error) {
    console.warn('No se pudo abrir el producto', error);
  } finally {
    chrome.notifications.clear(id);
  }
});

chrome.runtime.onMessage.addListener((mensaje, _remitente, responder) => {
  if (mensaje?.tipo === 'actualizar') {
    revisar().then(responder);
    return true; // respuesta asíncrona
  }
  return false;
});
