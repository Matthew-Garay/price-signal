# Historial de cambios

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
