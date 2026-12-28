# Política de privacidad: Price Signal

Última actualización: 28 de diciembre de 2026. Versión de la extensión: 3.1.0.

**Price Signal** es una extensión de Chrome que muestra el precio y el historial de los productos que tú sigues, y te avisa cuando bajan a tu precio objetivo. Funciona en tu navegador: no tiene cuentas, no tiene servidores propios y no envía tus datos a nadie.

## Resumen

- No pedimos nombre, correo, contraseña ni cuenta.
- No hay analítica, publicidad ni seguimiento.
- Tus productos, su historial y tus ajustes se guardan solo en tu navegador.
- La extensión solo se conecta a tiendas (para leer precios) y, si tú lo configuras, a un webhook o a una dirección de sincronización que tú indiques.

## Datos que se guardan en tu navegador

- **Productos que sigues:** nombre, enlaces a las tiendas, precio actual, historial de precios, tu precio objetivo, costo de envío e impuestos, etiquetas y palabras clave que tú escribas, y la dirección de la imagen del producto que publica la tienda.
- **Ajustes:** frecuencia de revisión, umbral de caída, tema, idioma y las opciones de avisos. Se guardan con `chrome.storage.sync`: si tienes sesión iniciada en Chrome con sincronización activada, Chrome puede copiar estos ajustes (no tus productos) entre tus equipos.
- **Datos temporales de sesión:** contadores de ofertas sin revisar, enlaces de las notificaciones y una captura de precio que dejaste a medias. Se borran al cerrar Chrome.

Ningún dato se guarda fuera de tu navegador, salvo en los casos de la siguiente sección.

## Datos que salen de tu navegador

- **Lectura de tiendas:** para revisar un producto, la extensión pide la página de la tienda, lee el precio y el nombre, y guarda el resultado. Esta lectura no envía tus cookies ni tu sesión. Si la tienda pide verificación (por ejemplo, un captcha), la extensión no la resuelve: el producto queda marcado como bloqueado. Si una lectura directa no basta (por ejemplo, porque la página muestra el precio con JavaScript), y tienes activada la opción "Leer páginas con JavaScript en ventana minimizada" en Ajustes (activada por defecto), la extensión abre una ventana minimizada con la página de la tienda. En ese caso la página se carga con tu sesión normal del navegador, como si la visitaras tú. Puedes desactivar esa opción; entonces la extensión no abre ventanas. Solo se lee la página del producto que sigues.
- **Detección al navegar (opcional, activada por defecto):** en las páginas `https` que visitas, la extensión lee solo los datos estructurados de producto que la propia página publica (JSON-LD o microdatos) para comparar el nombre o el código con los productos que ya sigues. No envía nada fuera de tu navegador. Si hay coincidencia, guarda una sugerencia local y el ícono muestra un número. Si no hay coincidencia, no se guarda nada. Puedes apagarlo en Ajustes.
- **Lectura desde la pestaña abierta:** la extensión lee el precio de la página exacta de una tienda que sigues, con tu propia sesión del navegador, cuando pulsas "Leer pestaña abierta" o cuando abres esa página. Al abrirla, la lectura ocurre como mucho una vez cada 30 minutos y solo si el precio viene de datos estructurados de la página, de OpenGraph o de un selector que tú guardaste. No envía nada fuera de tu equipo. Puedes apagarla en Ajustes.
- **robots.txt:** antes de leer una tienda, la extensión consulta su archivo `robots.txt` y respeta sus reglas.
- **Imagen del producto:** al mostrar un producto, tu navegador carga la imagen desde la tienda, por lo que la tienda puede ver esa solicitud como cualquier visita a su sitio.
- **Webhook (opcional):** si configuras una dirección `https` en Ajustes, la extensión envía un aviso en formato JSON cuando hay una alerta de precio. Ese aviso contiene el nombre del producto, su precio y moneda, el enlace de la tienda con el precio más bajo, el texto de la alerta y la hora. No incluye datos de tu cuenta ni de tu navegador. Solo se envía si concediste permiso a ese sitio.
- **Sincronización (opcional):** al pulsar "Probar" junto a la dirección de sincronización, la extensión lee esa dirección una vez para comprobar que responde. Esa dirección no se usa para nada más en esta versión.
- **Búsquedas:** si usas los botones de búsqueda en otras tiendas, la extensión abre una pestaña nueva con la búsqueda en ese sitio. Esa pestaña se rige por la política de ese sitio.

Price Signal no envía tus productos, tu historial ni tus ajustes a ningún servidor de la extensión.

## Captura de precio

Solo cuando pulsas "Capturar precio en la página", la extensión lee el elemento en el que haces clic, junto con su texto y una referencia para encontrarlo después. No toma capturas de pantalla ni guarda imágenes de la página.

## Exportar y respaldar

- **Exportar CSV:** crea un archivo en tu computadora con tus productos y precios. La extensión no lo envía a ningún lugar.
- **Guardar respaldo:** crea un archivo JSON con tus productos seguidos y su historial en tu computadora. La extensión no lo envía a ningún lugar.
- **Cargar respaldo:** lee un archivo que tú eliges desde tu computadora.

Estos archivos quedan bajo tu control. Si los compartes, es tu decisión.

## Permisos

- **storage:** guardar tus productos, historial y ajustes en tu navegador.
- **alarms:** revisar los productos con la frecuencia que elijas, mientras Chrome está abierto.
- **notifications:** avisarte cuando un producto baja, entra en oferta o llega a su mínimo. Puedes apagar estos avisos desde Chrome.
- **activeTab y scripting:** solo cuando pulsas "Capturar precio en la página", para leer el elemento que señalas en la pestaña actual.
- **Páginas https (scripts de contenido):** la extensión se ejecuta en las páginas `https` que visitas, solo para la detección al navegar descrita arriba. Chrome muestra esta capacidad al instalar la extensión como acceso a los datos de los sitios web.
- **offscreen:** leer el HTML de una página en un documento oculto de la extensión, sin abrir ninguna ventana.
- **Acceso a sitios (opcional):** Chrome te pide permiso para cada tienda o webhook cuando sigues un producto, capturas un precio o configuras un webhook. Sin ese permiso, la extensión no se conecta a ese sitio.

## Tus opciones

- **Borrar un producto:** en su ficha, usa "Eliminar". Se borra junto con su historial.
- **Borrar todo:** desinstala la extensión desde `chrome://extensions`. Chrome elimina sus datos guardados en tu navegador.
- **Apagar la detección al navegar:** desactiva "Sugerir productos que sigues al visitar otras tiendas" en Ajustes.
- **Dejar de compartir con el webhook o la sincronización:** borra la dirección en Ajustes. Así la extensión deja de enviar esos avisos o de leer esa dirección.

## Cambios frente a versiones anteriores

La versión 3.1.0 no descarga listas de productos desde GitHub, no envía avisos a Telegram y no hace búsquedas de productos por su cuenta. Si usabas una versión anterior, la política de esa versión ya no aplica a esta.

## Contacto

Para dudas sobre esta política, abre un tema en https://github.com/Matthew-Garay/price-signal/issues
