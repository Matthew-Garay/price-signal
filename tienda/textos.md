# Textos para la ficha de la Chrome Web Store: Price Signal 3.1.0

Written for: revisores de la Chrome Web Store y usuarios que buscan la extensión.

## Nombre

Price Signal: Price Tracker & Alerts

## Descripción corta (máximo 132 caracteres)

Sigue precios de productos, revisa su historial y recibe un aviso cuando bajan a tu precio objetivo.

## Descripción larga

Price Signal te ayuda a comprar en el momento justo. Añade los productos que te interesan con su enlace, y la extensión revisa su precio con la frecuencia que elijas. Verás el precio actual, el historial en una gráfica, el mínimo y el promedio de los últimos 30 días, y cuánto cuesta en total con envío e impuestos.

**Qué puedes hacer**

- Añadir un producto pegando su enlace, o capturando el precio directamente en la página de la tienda.
- Leer el precio de la página de la tienda que tienes abierta, con tu propia sesión, cuando pulsas "Leer pestaña abierta".
- Definir un precio objetivo y recibir un aviso cuando el producto lo alcanza.
- Recibir avisos cuando un producto llega a un mínimo histórico, baja más de tu umbral o cambia su disponibilidad.
- Seguir el mismo producto en varias tiendas y comparar sus precios.
- Recibir una sugerencia cuando abres otra tienda de un producto que ya sigues, y vincularla con un clic. Puedes apagarlo en Ajustes.
- Ver el precio aproximado en otra moneda, con tasas de cambio que se actualizan una vez al día.
- Recibir un aviso en cualquier cambio de precio, además de las alertas de baja, si lo activas en Ajustes.
- Ordenar, filtrar y etiquetar tu lista.
- Exportar tus productos a CSV o guardar un respaldo en tu computadora.

**Tus datos**

Tus productos, su historial y tus ajustes se guardan solo en tu navegador. No hay cuentas ni analítica, y la extensión no envía tus datos a ningún servidor propio. Los detalles están en la política de privacidad.

**Qué no hace**

No compra nada por ti y no cambia precios. Respeta el archivo robots.txt de cada tienda, y si una tienda muestra un captcha, el producto queda marcado como bloqueado en lugar de forzar la lectura.

## URL de la política de privacidad

https://github.com/Matthew-Garay/price-signal/blob/main/PRIVACIDAD.md

## Single purpose (formulario del Developer Dashboard)

Price Signal muestra el precio y el historial de los productos que tú eliges seguir en tiendas en línea, y te avisa cuando un producto alcanza tu precio objetivo, llega a un mínimo histórico o baja más que tu umbral. Su único propósito es el seguimiento de precios de esos productos. Los datos se guardan en tu navegador.

## Justificación de cada permiso

### Tasas de cambio (open.er-api.com)

La extensión tiene acceso fijo a open.er-api.com solo para descargar las tasas de cambio una vez al día, y así mostrar un precio aproximado en otra moneda. La petición no incluye tus productos, tus tiendas ni datos de tu navegador. Si no quieres esta petición, elige "Solo moneda original" en Ajustes.

### storage

Guarda en tu navegador los productos que sigues, su historial de precios, tus precios objetivo y tus ajustes. Sin este permiso la extensión no podría recordar tu lista entre sesiones. Los datos no salen de tu navegador.

### alarms

Programa la revisión de cada producto según la frecuencia que elijas en Ajustes: desde una hora hasta cada cinco días, o solo cuando la pidas tú con "Revisar ahora". Las alarmas funcionan mientras Chrome está abierto. Sin este permiso, la extensión no podría revisar los precios por su cuenta.

### notifications

Muestra un aviso de Chrome cuando un producto alcanza tu precio objetivo, llega a su mínimo histórico, baja más que el umbral que elegiste, cambia su disponibilidad o cambia su imagen. Puedes desactivar los avisos desde la configuración de Chrome. La extensión no usa este permiso para ningún otro fin.

### activeTab

Solo cuando pulsas "Capturar precio en la página" o "Usar pestaña actual", obtiene acceso a la pestaña que tienes abierta en ese momento, para leer el elemento que señalas. No da acceso a tus otras pestañas ni se usa en segundo plano.

### scripting

Inserta el lector de precios en la pestaña que tú eliges al capturar un precio, y lo ejecuta en la página de un producto que sigues cuando la lectura directa no basta. El código que se ejecuta viene incluido dentro de la extensión; no se descarga código remoto.

### offscreen

Crea un documento oculto de la extensión para leer el HTML de una página con DOMParser, sin abrir ninguna ventana. Ese documento se cierra al terminar cada lectura.

### Lectura de páginas que visitas (scripts de contenido, https://*/*)

La extensión incluye un script que se ejecuta en las páginas https que visitas. Solo lee los datos estructurados de producto que la propia página publica (JSON-LD o microdatos), y los compara con los productos que ya sigues. Si hay coincidencia, guarda una sugerencia en tu navegador; si no la hay, no guarda nada. No envía nada fuera de tu equipo y puedes apagarlo en Ajustes. Sin este script no se podría sugerirte otras tiendas de tus productos.

### Acceso a sitios de tiendas (permiso opcional por sitio)

Chrome te pide permiso para cada sitio desde el que la extensión lee un precio: la tienda de un producto que sigues. La extensión no pide acceso a todos los sitios a la vez. La lectura desde la pestaña abierta usa ese mismo permiso. Sin el permiso de un sitio, la extensión no se conecta a él.
