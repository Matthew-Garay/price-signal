# Política de privacidad: Price Signal

Última actualización: 23 de diciembre de 2026.

**Price Signal** es una extensión de Chrome que muestra el precio y el historial de productos, te deja seguir productos por enlace y avisa cuando bajan a tu precio objetivo.

## Datos que maneja

- **No recopilamos datos personales.** No pedimos nombre, correo, cuenta ni historial de navegación, y no tenemos servidores que guarden tu información.
- **Lista publicada e historial:** la extensión descarga dos archivos públicos del proyecto desde GitHub: `precios.json` (precios actuales) e `historial.json` (registro de precios por revisión).
- **Productos que sigues:** guardamos el enlace de cada producto, su precio, tu precio objetivo, las etiquetas que le pongas y su historial de precios, solo en tu navegador.
- **Lectura de páginas:** para los productos que sigues, la extensión abre la página de la tienda en una pestaña en segundo plano, lee el precio y cierra la pestaña. Se usa tu propia sesión del navegador para ver la página como la ves tú. No enviamos nada de esa lectura a terceros.
- **Captura de precio:** solo cuando pulsas "Capturar precio en la página", la extensión lee el elemento en el que haces clic en esa página. Al elegir el precio se guarda también una vista previa pequeña (imagen JPEG) de esa zona de la página, solo en tu navegador, para reconocer el producto. Chrome la genera con la pestaña visible; si no puede, el producto se guarda sin vista previa.
- **Ofertas sin leer:** para mostrar el número en el ícono, la extensión guarda en tu navegador el precio de cada oferta que ya abriste.
- **Avisos (opcionales):** el proyecto puede enviar avisos de ofertas por Telegram o a un webhook configurado por su administrador. Esos avisos contienen nombres y precios de productos, no datos tuyos.
- **Exportar CSV:** genera un archivo en tu computadora con tus productos y precios. La extensión no lo envía a ningún lugar.
- **Respaldo:** "Guardar respaldo" crea un archivo JSON con tus productos seguidos (enlaces, precios, historial y vista previa) en tu computadora. "Cargar respaldo" lee un archivo que tú eliges desde tu computadora. La extensión no envía estos archivos a ningún lugar.

## Permisos

- **Notificaciones:** avisarte cuando un producto baja, entra en oferta o llega a su mínimo histórico.
- **Almacenamiento y alarmas:** guardar tus productos y revisarlos con la frecuencia que elijas en Ajustes (de cada hora a cada 5 días, o solo cuando lo pidas) mientras Chrome está abierto.
- **Notificaciones:** puedes apagar los avisos de Chrome en Ajustes. Los avisos de Telegram o webhook, si existen, no dependen de ese interruptor.
- **Pestaña activa y scripting:** solo cuando pulsas "Capturar precio en la página" o "Usar pestaña actual", para leer el precio que señalas.
- **raw.githubusercontent.com:** descargar la lista publicada y el historial.
- **Acceso a sitios de tiendas (opcional):** Chrome te pide permiso para cada tienda cuando sigues un producto o capturas un precio de ella. Sin ese permiso la extensión no lee esa página.

Puedes borrar todo desde Ajustes > Borrar productos seguidos, o desde los datos de la extensión en `chrome://extensions`.

## Contacto

Para dudas sobre esta política, abre un tema en https://github.com/Matthew-Garay/price-signal/issues
