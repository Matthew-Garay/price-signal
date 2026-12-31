# Historial de cambios

## 4.0.2 — 31 de diciembre de 2026

- **Sin "Error" cuando el precio está en pantalla:** al guardar una captura, el precio se lee en la pestaña donde lo elegiste. Antes se volvía a pedir la página y muchas tiendas rechazan esa petición.
- **Tiendas que rechazan la lectura directa** (conexión cortada, 403, 404 o 5xx): la página se abre un momento en una ventana minimizada. Si tampoco se puede leer, se conserva el último precio. Un captcha se marca como "Bloqueado"; no se intenta resolver.
- **El idioma no cambiaba:** si los archivos de la extensión se actualizaban sin pulsar recargar en `chrome://extensions`, la ventana nueva hablaba con un motor anterior que no conocía los idiomas. Ahora la extensión lo detecta al abrir la ventana y se recarga sola.
- **Todo cambia de idioma:** los motivos de error, la página de permiso y las notificaciones de Chrome salen en el idioma elegido. Antes salían siempre en español.
- **Un "Error" viejo ya no se queda en pantalla:** al actualizar, las tiendas con error o bloqueadas se revisan enseguida. El aviso de un error inesperado dice la causa.
- **Mercado Libre y Amazon no se revisan en segundo plano,** como ya decía el README. Antes la extensión lo intentaba y el producto podía quedar en "Error" o "Bloqueado". El precio de Mercado Libre se actualiza cuando abres la página del producto, también si llegas por un anuncio o por el buscador. Si esa lectura falla, se intenta otra vez en la siguiente visita, sin esperar 30 minutos.
- **robots.txt:** si responde 4xx, se entiende que no hay reglas (RFC 9309). Antes se mostraba como si la tienda lo prohibiera.
- **El precio que eliges manda:** ya no lo reemplaza el precio de lista tachado que algunas tiendas declaran en sus datos.
- **Enlaces de anuncios:** la dirección se guarda sin los parámetros de publicidad. Capturar el mismo producto desde otro anuncio ya no crea un duplicado.
- **Productos con la misma ruta** (`?id=1` y `?id=2`): abrir uno ya no cambia el precio del otro.
- Se leen páginas de hasta 8 MB y precios que tardan hasta 12 segundos en aparecer. El precio objetivo funciona en tiendas que solo escriben "$".
- Se retira la lectura con IA de Anthropic y se borra la clave que estuviera guardada.
- La política de privacidad describe los avisos externos y los cambios de esta versión.

## 4.0.0 — en curso

- Solo en este equipo: se quitan el webhook y la sincronización. Los ajustes pasan de `chrome.storage.sync` a `chrome.storage.local`. Al actualizar, los ajustes que hubiera en la sincronización de Chrome se copian una vez.
- Idiomas `es`, `en`, `pt` y `fr` para el nombre y la descripción de la extensión (`_locales`).
- Permiso `unlimitedStorage` para guardar historial sin el límite de 10 MB.
- Menú contextual "Seguir precio / elemento": al hacer clic derecho en una página https abre el selector de precio en esa pestaña.
- Mostrar el precio aproximado en otra moneda (USD, EUR, MXN, ARS, COP, CLP, PEN, BRL, GBP, JPY), con tasas de open.er-api.com cacheadas 24 horas. Ajuste "Mostrar también en".
- Aviso opcional en cualquier cambio de precio ("Avisar cuando el precio cambie").

## Sin publicar

- **Lectura automática al abrir una tienda seguida:** al abrir la página exacta de una tienda que sigues, se lee el precio sola, como mucho cada 30 minutos. Solo acepta datos estructurados, OpenGraph o un selector guardado por ti. Ajuste nuevo en Ajustes: "Leer el precio al abrir la página de una tienda que sigues".

## 3.1.0 — 28 de diciembre de 2026

- **Leer pestaña abierta:** lee el precio de la página exacta de la tienda que tienes abierta, con tu propia sesión del navegador. Solo se acepta la URL guardada; otra página del mismo sitio se rechaza.
- **Filtros por estado del último cambio:** Todos, Cambiados, Ha bajado y Ha subido. Reemplazan al chip "Bajadas".
- **Detección al navegar:** sugiere vincular otra tienda del producto cuando la visitas, a partir de datos estructurados de la página. Se puede apagar en Ajustes.
- **Muro de inicio de sesión o captcha:** el producto queda como "Bloqueado" con un motivo claro. Antes aparecía como "Sin precio".
- **Vincular a:** al pegar un enlace puedes añadirlo como otra tienda de un producto existente.
- Permiso por sitio desde una pestaña propia (`permiso.html`).
- Limpieza: se quitaron `tienda/icon.png` (duplicado del ícono de la extensión) y `tienda/captura-1280x800.png` (sin uso).

## 3.0.0 — 24 de diciembre de 2026

- Nueva versión de la extensión que reemplaza la 2.x.
- Lectura de precios con JSON-LD, OpenGraph, selector visual y lectura en una ventana minimizada para páginas con JavaScript.
- Respeta `robots.txt`, guarda historial y métricas, y exporta CSV y respaldo JSON.
- Recomienda la tienda más barata entre las que sigues.
- Sin búsqueda automática en tiendas y sin descarga de listas desde GitHub.
