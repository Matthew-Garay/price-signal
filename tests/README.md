# Pruebas de Price Signal

Pruebas del bot de precios (`scraper.py`) y de la extensión de Chrome (`extension-chrome/`).
No modifican `productos.json`, `precios.json`, `historial.json` ni la extensión: todo se
escribe en carpetas temporales.

## Preparar el entorno

Desde la raíz del proyecto:

```
pip install -r requirements.txt
python -m playwright install chromium
```

Se usa Python 3.12, igual que el workflow de GitHub Actions.

## Ejecutar

Todas las pruebas (tarda cerca de 1 minuto):

```
python tests/ejecutar_todo.py
```

Una sola prueba:

```
python tests/test_bot_alertas.py
```

Pruebas unitarias del parser y de las métricas de la extensión v3 (`extension-v3/`), con Node 18 o superior.
No las ejecuta `ejecutar_todo.py`:

```
node --test tests/test_parser_metrics.mjs
```

Cada archivo termina con `TODAS OK (n comprobaciones)` o lista las comprobaciones que fallaron,
y sale con código 1 si algo falla.

## Qué cubre cada archivo

| Archivo | Qué comprueba | Necesita |
|---|---|---|
| `test_bot_estadisticas.py` | JSON-LD (precio y disponibilidad), elección de la tienda más barata, agotado vs. error, estados de precio, anomalías, webhook solo con https | Python |
| `test_bot_alertas.py` | Reglas de alerta por producto, eventos (objetivo, mínimo, bajada, disponibilidad, imagen), mensajes, histéresis | Python |
| `test_bot_fuentes.py` | Escalera para URLs que eliges (JSON-LD, meta OpenGraph, selector CSS, precio común), robots.txt, captcha, palabras clave en la página, separadores de miles, `selector_css` opcional | Python; Chromium para los casos con navegador |
| `test_bot_filtros.py` | Lectura de precios en distintos formatos, palabras clave y precio mínimo, JSON-LD con `@graph` | Python |
| `test_bot_integracion.py` | Seis revisiones seguidas con tres tiendas en un servidor local: caída sospechosa, confirmación, tienda que deja de responder, agotado | Python + Chromium |
| `test_bot_eventos.py` | Qué avisos se envían en una secuencia (sin repetir avisos sin cambios, un solo aviso agrupado, aviso de agotado) | Python + Chromium |
| `test_extension_popup.py` | Publicados y seguidos, búsqueda sin acentos, orden, marcado de leídos, insignia, exportación CSV, errores de JavaScript | Chromium con la extensión |
| `test_extension_graficas.py` | Novedades, gráfica con rangos de 30 días / 90 días / 1 año / todo, filtros de estado, «Revisar», reordenado, ajustes, reinicio de historiales | Chromium con la extensión |
| `test_extension_respaldo.py` | Guardar y cargar respaldo JSON, duplicados, archivos inválidos, límite de 15 productos, y que la búsqueda de Mercado Libre ya no existe | Chromium con la extensión |
| `test_extension_multi_seleccion.py` | Elegir dos precios de una misma página con el selector visual, no duplicar, Esc muestra el resumen y luego cierra | Chromium con la extensión |

Archivos de apoyo: `comun.py` (ayudas compartidas), `ejecutar_todo.py` (ejecuta todo) y
`fixtures/multi.html` (página de prueba del selector).

## Cómo funcionan las pruebas de la extensión

Cada prueba copia `extension-chrome/` a una carpeta temporal y abre Chromium con esa copia
usando Playwright. Los datos de prueba se escriben en `chrome.storage` del service worker.
La página de la prueba de multi-selección se sirve con interceptación de Playwright, así que
no hace falta servidor ni certificado. Para esa copia se añade un permiso de host de prueba.

## Qué no cubren

- **Arrastre con el ratón real** en el popup. Playwright no inicia arrastres nativos de HTML5
  en el Chromium headless; el reordenado se prueba con los mismos eventos disparados a mano.
  Hay que probarlo con el ratón en Chrome.
- **Vista previa de la captura** (`captureVisibleTab`): requiere un gesto real del usuario
  (`activeTab`). El recorte en sí sí se verificó con una imagen de prueba.
- **Instalación en Chrome y revisión de Chrome Web Store.**
- **Tiendas reales.** Las pruebas del bot usan páginas locales, así que no dependen de la red ni de
  que una tienda esté disponible. El bot no consulta búsquedas de Mercado Libre ni de Amazon.
- **El workflow de GitHub Actions.** Se prueba aparte, con *Actions → Run workflow*.

## Al agregar una función

Agrega la comprobación al archivo que corresponda, o un `test_*.py` nuevo que use
`comun.Pruebas`. `ejecutar_todo.py` encuentra cualquier archivo que empiece con `test_`.
