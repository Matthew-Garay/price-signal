# Política de privacidad: Monitor de precios

Última actualización: 23 de diciembre de 2026.

**Monitor de precios** es una extensión de Chrome que muestra precios, te deja seguir productos por enlace y avisa cuando bajan de tu precio objetivo.

## Datos que maneja

- **No recopilamos datos personales.** No pedimos nombre, correo, cuenta ni historial de navegación, y no tenemos servidores que guarden tu información.
- **Lista publicada:** la extensión descarga un archivo público con precios (`precios.json`) desde GitHub.
- **Productos que sigues:** guardamos el enlace de cada producto, su precio, tu precio objetivo y el historial de precios, solo en tu navegador.
- **Lectura de páginas:** para los productos que sigues, la extensión descarga la página de la tienda y lee el precio. No envía nada a terceros, no usa cookies ni tu sesión en la tienda.
- **Búsqueda por nombre:** consulta la API pública de Mercado Libre. Tu búsqueda se envía a Mercado Libre, según su propia política de privacidad.

## Permisos

- **Notificaciones:** avisarte cuando un producto baja o llega a tu precio objetivo.
- **Almacenamiento y alarmas:** guardar tus productos y revisarlos mientras Chrome está abierto.
- **Pestaña activa:** solo cuando pulsas "Elegir precio con un clic", para leer el precio que señalas en esa página.
- **raw.githubusercontent.com y api.mercadolibre.com:** descargar la lista publicada y consultar la búsqueda.
- **Acceso a sitios de tiendas (opcional):** Chrome te pide permiso para cada tienda cuando sigues un producto de ella. Sin ese permiso la extensión no lee esa página.

Puedes borrar todo desde Ajustes > Borrar productos seguidos, o desde los datos de la extensión en `chrome://extensions`.

## Contacto

Para dudas sobre esta política, abre un tema en https://github.com/Matthew-Garay/monitor-precios/issues
