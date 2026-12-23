# Política de privacidad: PricePulse

Última actualización: 23 de diciembre de 2026.

**PricePulse** es una extensión de Chrome que muestra el precio y el historial de productos, te deja seguir productos por enlace y avisa cuando bajan a tu precio objetivo.

## Datos que maneja

- **No recopilamos datos personales.** No pedimos nombre, correo, cuenta ni historial de navegación, y no tenemos servidores que guarden tu información.
- **Lista publicada e historial:** la extensión descarga dos archivos públicos del proyecto desde GitHub: `precios.json` (precios actuales) e `historial.json` (registro de precios por revisión).
- **Productos que sigues:** guardamos el enlace de cada producto, su precio, tu precio objetivo, las etiquetas que le pongas y su historial de precios, solo en tu navegador.
- **Lectura de páginas:** para los productos que sigues, la extensión abre la página de la tienda en una pestaña en segundo plano, lee el precio y cierra la pestaña. Se usa tu propia sesión del navegador para ver la página como la ves tú. No enviamos nada de esa lectura a terceros.
- **Captura de precio:** solo cuando pulsas "Capturar precio en la página", la extensión lee el elemento en el que haces clic en esa página.
- **Búsqueda por nombre:** consulta la API pública de Mercado Libre. Tu búsqueda se envía a Mercado Libre, según su propia política de privacidad.
- **Avisos por Telegram (opcional):** el proyecto puede enviar avisos de ofertas a un chat de Telegram configurado por su administrador. Esos avisos contienen nombres y precios de productos, no datos tuyos.

## Permisos

- **Notificaciones:** avisarte cuando un producto baja, entra en oferta o llega a su mínimo histórico.
- **Almacenamiento y alarmas:** guardar tus productos y revisarlos cada hora mientras Chrome está abierto.
- **Pestaña activa y scripting:** solo cuando pulsas "Capturar precio en la página" o "Usar pestaña actual", para leer el precio que señalas.
- **raw.githubusercontent.com y api.mercadolibre.com:** descargar la lista publicada, el historial y la búsqueda.
- **Acceso a sitios de tiendas (opcional):** Chrome te pide permiso para cada tienda cuando sigues un producto o capturas un precio de ella. Sin ese permiso la extensión no lee esa página.

Puedes borrar todo desde Ajustes > Borrar productos seguidos, o desde los datos de la extensión en `chrome://extensions`.

## Contacto

Para dudas sobre esta política, abre un tema en https://github.com/Matthew-Garay/monitor-precios/issues
