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

Pruebas de la extensión (`extension-chrome/`) con Node 18 o superior. No las ejecuta `ejecutar_todo.py`:

```
node --test tests/pruebas.js
```

- `pruebas.js`: módulos de monedas, historial, almacén, exportación, heurística, estructurados (incluida la
  entrada cruda del detector), selector, alertas, cola y revisión; service worker con `chrome` simulado;
  y comprobaciones de coherencia entre páginas, mensajes, locales, imports, manifest y content script.

Para la extracción sobre páginas reales (captcha, Shadow DOM, datos estructurados), `tienda-prueba.html` corre
20 escenarios en Chromium. Sirve la raíz del proyecto por HTTP y abre la página:

```
python -m http.server 8000
```

Luego abre `http://localhost:8000/tests/tienda-prueba.html`. El resultado aparece en la página y en `window.__resultado`.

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
| `test_extension_v3_backend.py` | Alta de producto y lectura JSON-LD, offscreen cerrado, alertas de objetivo y mínimo, sin repetir avisos, lecturas sospechosas y confirmación, página con JavaScript, captcha, robots.txt, permisos de host, selector visual con shadow DOM, ajustes y métricas | Chromium + openssl |
| `test_extension_v3_popup.py` | Popup (`interfaz/popup.html`): estado vacío, ventana de 400 × 580 sin desbordamiento, costo total, gráfica, revisar y editar, búsqueda y filtros, tema y textos en español; página de ajustes (`interfaz/ajustes.html`): reglas, CSV, respaldo y carga de respaldo; eliminar con confirmación, captura pendiente, reordenado y errores de consola | Chromium + openssl |
| `test_extension_v3_auditoria.py` | Regresiones de la auditoría: JSON-LD no confirmado, `AggregateOffer`, CLP sin decimales, `cf-mitigated`, selector visual con precio tachado por CSS, KPI de mínimo con una sola lectura | Chromium + openssl |
| `test_extension_v3_permiso.py` | Permiso de sitio desde la pestaña de la extensión: se abre la pestaña, rechazar no guarda ni deja pendientes, conceder guarda el producto (el permiso se simula en headless) | Chromium + openssl |
| `test_extension_v3_vincular.py` | Pegar un enlace de otra tienda con «Vincular a» (se añade como tienda, no como producto nuevo), sin elegir crea producto aparte, y «Buscar en otras tiendas» abre las pestañas | Chromium + openssl |
| `test_extension_v3_deteccion.py` | Detección al navegar: sugiere vincular una página de otra tienda del producto que ya sigues, solo con datos estructurados; insignia; ajuste apagado; vincular desde el aviso | Chromium + openssl |
| `test_extension_v3_idioma.py` | Idioma de la interfaz: con «Igual que el navegador» los textos salen en español; al elegir inglés o francés cambian la ventana y la página de ajustes, aunque Chrome esté en español; volver a automático restaura el español. También cambian los motivos de error y la página de permiso. Si los archivos cambian en el disco sin recargar la extensión, se recarga sola al abrir la ventana. Los textos esperados salen de `_locales` | Chromium + openssl |
| `test_extension_v3_captura.py` | Captura con selector en la página: Esc pasa a confirmar el precio elegido en el propio panel, Enter guarda y la tienda queda leída con el selector (estática y con JavaScript) | Chromium + openssl |
| `test_extension_v3_tiendas.py` | Tiendas difíciles: las que cortan o niegan (403) una petición simple y abren bien en el navegador, 403 también en el navegador, producto retirado, precio tardío, página pesada, oferta con precio tachado, enlace de anuncio repetido, y abrir y cerrar la página de un producto seguido | Chromium + openssl |
| `test_extension_v3_borradores.py` | Lo escrito en el formulario de enlace sigue ahí al cerrar la ventana y se borra al guardar | Chromium + openssl |
| `test_extension_v3_resumen.py` | Ventana: selector de idioma rápido (inglés y de vuelta a español); selector CSS en el formulario de enlace (inválido no guarda, válido lee 1299.00); pestaña de métricas con cifras y gráficas | Chromium + openssl |

Archivos de apoyo: `comun.py` (ayudas de las pruebas del bot), `v3_comun.py` (servidor HTTPS local,
certificado temporal y copia de la extensión para las pruebas de la v3) y `ejecutar_todo.py`
(ejecuta todo).

## Cómo funcionan las pruebas de la extensión

Las pruebas de la extensión copian `extension-chrome/` a una carpeta temporal, abren Chromium con
esa copia usando Playwright y sirven las páginas de prueba desde un servidor HTTPS en `127.0.0.1`.
El certificado se crea en cada ejecución con `openssl`, que debe estar en el PATH (viene con
Git for Windows). Para esa copia se añade un permiso de host de prueba (`prueba.local`); el repo
no cambia. Los datos de prueba se escriben en `chrome.storage` del service worker.

## Qué no cubren

- **Arrastre con el ratón real** en el popup. Playwright no inicia arrastres nativos de HTML5
  en el Chromium headless; el reordenado se prueba con los mismos eventos disparados a mano.
  Hay que probarlo con el ratón en Chrome.
- **Instalación en Chrome y revisión de Chrome Web Store.**
- **Tiendas reales.** Las pruebas del bot usan páginas locales, así que no dependen de la red ni de
  que una tienda esté disponible. El bot no consulta búsquedas de Mercado Libre ni de Amazon.
- **El workflow de GitHub Actions.** Se prueba aparte, con *Actions → Run workflow*.

## Al agregar una función

Agrega la comprobación al archivo que corresponda, o un `test_*.py` nuevo que use
`comun.Pruebas`. `ejecutar_todo.py` encuentra cualquier archivo que empiece con `test_`.
