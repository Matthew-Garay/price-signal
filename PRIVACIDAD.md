# Política de privacidad: Price Signal

Última actualización: 31 de diciembre de 2026. Versión de la extensión: 4.0.2.

**Price Signal** es una extensión de Chrome que muestra el precio y el historial de los productos que tú sigues, y te avisa cuando bajan a tu precio objetivo. Funciona en tu navegador: no tiene cuentas ni servidores propios, y tus datos se quedan en tu equipo salvo que actives un aviso externo.

## Resumen

- No pedimos nombre, correo, contraseña ni cuenta.
- No hay analítica, publicidad ni seguimiento.
- Tus productos, su historial y tus ajustes se guardan solo en tu navegador.
- La extensión se conecta a las tiendas de tus productos para leer sus precios. Solo envía avisos a otro servicio si tú lo configuras.

## Datos que se guardan en tu navegador

- **Productos que sigues:** nombre, enlaces a las tiendas, precio actual, historial de precios, tu precio objetivo, costo de envío e impuestos, etiquetas y palabras clave que tú escribas, y la dirección de la imagen del producto que publica la tienda.
- **Ajustes:** frecuencia de revisión, umbral de caída, tema, idioma y las opciones de avisos. Se guardan solo en este equipo, con `chrome.storage.local`. La extensión no usa la sincronización de tu cuenta de Chrome.
- **Datos temporales de sesión:** contadores de ofertas sin revisar, enlaces de las notificaciones y una captura de precio que dejaste a medias. Se borran al cerrar Chrome.

Ningún dato se guarda fuera de tu navegador, salvo en los casos de la siguiente sección.

## Datos que salen de tu navegador

- **Lectura de tiendas:** para revisar un producto, la extensión pide la página de la tienda, lee el precio y el nombre, y guarda el resultado. Esta lectura no envía tus cookies ni tu sesión. Si la tienda pide verificación (por ejemplo, un captcha), la extensión no la resuelve: el producto queda marcado como bloqueado. Si la lectura directa no basta (por ejemplo, porque la tienda la rechaza o porque la página muestra el precio con JavaScript) y tienes activada la opción "Si la lectura directa falla, abrir la página un momento en una ventana minimizada" en Ajustes (activada por defecto), la extensión abre una ventana minimizada con la página de la tienda. En ese caso la página se carga con tu sesión normal del navegador, como si la visitaras tú. Puedes desactivar esa opción; entonces la extensión no abre ventanas. Solo se lee la página del producto que sigues. Mercado Libre y Amazon no se revisan en segundo plano: su precio se lee solo con la página del producto abierta.
- **Detección al navegar (opcional, activada por defecto):** en las páginas `https` que visitas, la extensión lee solo los datos estructurados de producto que la propia página publica (JSON-LD o microdatos) para comparar el nombre o el código con los productos que ya sigues. No envía nada fuera de tu navegador. Si hay coincidencia, guarda una sugerencia local y el ícono muestra un número. Si no hay coincidencia, no se guarda nada. Puedes apagarlo en Ajustes.
- **Lectura desde la pestaña abierta:** la extensión lee el precio de la página exacta de una tienda que sigues, con tu propia sesión del navegador, cuando pulsas "Leer pestaña abierta" o cuando abres esa página. Al abrirla, la lectura ocurre como mucho una vez cada 30 minutos y solo si el precio viene de datos estructurados de la página, de OpenGraph o de un selector que tú guardaste. No envía nada fuera de tu equipo. Puedes apagarla en Ajustes.
- **Tasas de cambio (opcional):** si eliges mostrar precios en otra moneda, la extensión pide a open.er-api.com las tasas de cambio una vez al día. Esa petición solo pide las tasas: no incluye tus productos, tus tiendas ni tus datos. Puedes elegir "Solo moneda original" en Ajustes para no hacerla.
- **Avisos externos (opcionales, apagados por defecto):** si configuras ntfy, Telegram, Google Apps Script o Resend, cada aviso se envía a ese servicio con el nombre del producto, su precio y el enlace de la tienda. Con Resend también se envía el correo de destino que indiques. Las claves de esos servicios se guardan solo en este equipo.
- **robots.txt:** antes de leer una tienda, la extensión consulta su archivo `robots.txt` y respeta sus reglas.
- **Imagen del producto:** al mostrar un producto, tu navegador carga la imagen desde la tienda, por lo que la tienda puede ver esa solicitud como cualquier visita a su sitio.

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
- **Acceso a sitios (opcional):** Chrome te pide permiso para cada tienda cuando sigues un producto o capturas un precio. Sin ese permiso, la extensión no se conecta a ese sitio.

## Tus opciones

- **Borrar un producto:** en su ficha, usa "Eliminar". Se borra junto con su historial.
- **Borrar todo:** desinstala la extensión desde `chrome://extensions`. Chrome elimina sus datos guardados en tu navegador.
- **Apagar la detección al navegar:** desactiva "Sugerir productos que sigues al visitar otras tiendas" en Ajustes.
- **Dejar de seguir una tienda:** elimina el producto o la tienda en la extensión. Así deja de leerse esa página.

## Cambios frente a versiones anteriores

Desde la versión 3.0, la extensión no descarga listas de productos desde GitHub ni hace búsquedas de productos por su cuenta. La 4.0 añadió los avisos externos opcionales. La 4.0.1 retiró la lectura opcional con IA y borra la clave que estuviera guardada. Si usabas una versión anterior, la política de esa versión ya no aplica a esta.

## Contacto

Para dudas sobre esta política, abre un tema en https://github.com/Matthew-Garay/price-signal/issues
