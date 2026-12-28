"""Pruebas e2e de la interfaz nueva en Chromium real (interfaz/popup.html, 400x580) y de la página de ajustes
(interfaz/ajustes.html): alta, revisión, edición, búsqueda, tema, reglas, exportación, respaldo, borrado,
captura pendiente y reordenado.

Los textos salen de _locales y siguen el idioma del navegador: la prueba lo fija en español con --lang=es-ES.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_popup.py
"""
import json
import re
import sys
import tempfile
from pathlib import Path

import v3_comun as base
from playwright.sync_api import sync_playwright


def solo_digitos(texto):
    """Los importes cambian de separador según el idioma (4,699.00 o 4699,00): se comparan solo los dígitos."""
    return re.sub(r"\D", "", texto)


def main():
    base.preparar_extension()
    servidor, puerto = base.iniciar_servidor()
    url_base = f"https://prueba.local:{puerto}"
    perfil = tempfile.mkdtemp(prefix="ps-popup-")
    args = [
        f"--disable-extensions-except={base.EXT}",
        f"--load-extension={base.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--ignore-certificate-errors",
        "--lang=es-ES",
    ]
    errores = []
    check = base.verificar
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(perfil, channel="chromium", headless=True, args=args)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def listar():
            return probador.evaluate("() => window.enviar({tipo:'listar'})")["productos"]

        popup = ctx.new_page()
        popup.set_viewport_size({"width": 400, "height": 580})
        popup.on("pageerror", lambda e: errores.append(f"pageerror: {e}"))
        popup.on("console", lambda m: errores.append(f"console: {m.text}") if m.type == "error" else None)
        popup.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        popup.wait_for_selector("#vacio:not([hidden])", timeout=10000)

        # 1. Estado vacío y tamaño
        check("estado vacío visible sin productos", popup.is_visible("#vacio"))
        check("cifras ocultas sin productos", not popup.is_visible("#cifras"))
        medidas = popup.evaluate("() => [window.innerWidth, window.innerHeight]")
        check("ventana 400 × 580", medidas == [400, 580], str(medidas))
        sin_desborde = popup.evaluate("() => { const c = document.querySelector('.contenido'); return c.scrollWidth <= c.clientWidth; }")
        check("sin desbordamiento horizontal", sin_desborde)

        # 2. Alta con enlace pegado
        popup.click('.pestana[data-pestana="capturar"]')
        popup.fill('#form-enlace input[name="url"]', f"{url_base}/producto")
        popup.fill('#form-enlace input[name="objetivo"]', "4000")
        popup.fill('#form-enlace input[name="envio"]', "100")
        popup.fill('#form-enlace input[name="tags"]', "audio, sony")
        popup.click('#form-enlace button[type="submit"]')
        popup.wait_for_selector("#panel-watchlist:not([hidden])", timeout=40000)
        popup.wait_for_selector(".fila", timeout=20000)
        check("fila creada tras pegar el enlace", popup.locator(".fila").count() == 1)
        check("precio 4,699 mostrado en la fila", "469900" in solo_digitos(popup.inner_text(".fila .precio")))
        check("cifra vigilados = 1", popup.inner_text("#cifra-vigilados") == "1")
        check("etiqueta #audio mostrada", "#audio" in popup.inner_text(".fila"))

        # 3. Detalle: costo total con envío, estado de gráfica con una sola lectura
        popup.click(".fila")
        popup.wait_for_selector("#vista-detalle:not([hidden])")
        stats = popup.inner_text("#vista-detalle .estadisticas")
        check("costo total = precio + envío ($4,799.00)", "479900" in solo_digitos(stats), stats)
        check("gráfica avisa que falta historial", popup.is_visible("#vista-detalle .grafica-vacia"))
        popup.click("#vista-detalle .boton.pequeno")
        popup.wait_for_selector("#vista-lista:not([hidden])")

        # 4. Bajada de precio: revisar ahora, gráfica, indicador de bajada
        # Dos lecturas en minutos distintos (agregarLectura fusiona las del mismo minuto).
        popup.wait_for_timeout(65000)
        base.ESTADO.update({"precio": "3999.00", "visible": "$3,999.00"})
        popup.click(".fila")
        popup.click('#vista-detalle .acciones button.primario:has-text("Revisar ahora")')
        popup.wait_for_function(
            "() => (document.querySelector('#vista-detalle .precio')?.textContent || '').replace(/\\D/g, '').includes('399900')",
            timeout=40000,
        )
        check("tras revisar muestra $3,999.00", True)
        check("gráfica con dos lecturas", popup.is_visible("#vista-detalle .grafica"))
        check("indicador de bajada en el detalle", popup.locator("#vista-detalle .variacion.bajo").count() == 1)

        # 5. Editar: envío nuevo recalcula el costo total
        popup.click('#vista-detalle .acciones button:has-text("Editar")')
        popup.fill("#vista-detalle form input[name='envio']", "200")
        popup.click("#vista-detalle form button[type='submit']")
        popup.wait_for_function(
            "() => [...document.querySelectorAll('#vista-detalle .estadistica')].some(n => n.textContent.replace(/\\D/g, '').includes('419900'))",
            timeout=20000,
        )
        check("editar envío recalcula costo ($4,199.00)", True)
        popup.click("#vista-detalle .boton.pequeno")
        popup.wait_for_selector("#vista-lista:not([hidden])")

        # 6. Filtros: búsqueda y estado del último cambio (Todos, Cambiados, Ha bajado, Ha subido)
        popup.fill("#buscar", "xyz-no-existe")
        check("búsqueda sin coincidencias muestra aviso", popup.is_visible("#sin-resultados"))
        popup.fill("#buscar", "")
        popup.click('[data-estado="bajo"]')
        check("filtro Ha bajado deja la fila bajada", popup.locator(".fila").count() == 1)
        check("la fila bajada resalta en verde", popup.locator(".fila.destacada-bajo").count() == 1)
        check("el chip activo queda marcado", popup.get_attribute('[data-estado="bajo"]', "aria-pressed") == "true"
              and popup.get_attribute('[data-estado="todos"]', "aria-pressed") == "false")
        popup.click('[data-estado="subio"]')
        check("filtro Ha subido no muestra la fila que bajó", popup.locator(".fila").count() == 0)
        popup.click('[data-estado="cambiados"]')
        check("filtro Cambiados muestra la fila que cambió", popup.locator(".fila").count() == 1)
        popup.click('[data-estado="todos"]')
        check("filtro Todos restaura la lista", popup.locator(".fila").count() >= 1)

        # 7. Tema (por defecto claro) e idioma (sigue al navegador)
        check("tema claro por defecto", popup.evaluate("() => document.documentElement.dataset.tema") == "claro")
        popup.click("#boton-tema")
        check("tema oscuro al alternar", popup.evaluate("() => document.documentElement.dataset.tema") == "oscuro")
        popup.click("#boton-tema")
        check("tema claro al volver a alternar", popup.evaluate("() => document.documentElement.dataset.tema") == "claro")
        check("textos en español (idioma del navegador)", popup.evaluate("() => document.documentElement.lang") == "es")

        # 8. Ajustes (página propia): reglas, exportación CSV y respaldo
        ajustes = ctx.new_page()
        ajustes.on("pageerror", lambda e: errores.append(f"pageerror ajustes: {e}"))
        ajustes.goto(f"chrome-extension://{ext_id}/interfaz/ajustes.html")
        ajustes.wait_for_selector("#aj-guardar", timeout=10000)
        ajustes.click("#aj-guardar")
        ajustes.wait_for_selector("#aviso:not([hidden])", timeout=5000)
        check("reglas guardadas con aviso", "Reglas guardadas" in ajustes.inner_text("#aviso"))
        with ajustes.expect_download() as descarga_csv:
            ajustes.click("#aj-exportar-csv")
        csv_texto = Path(descarga_csv.value.path()).read_text(encoding="utf-8-sig")
        check("CSV exportado con cabecera y filas", csv_texto.startswith("producto,tienda,fecha,precio") and csv_texto.count("\n") >= 1, csv_texto[:120])
        with ajustes.expect_download() as descarga_resp:
            ajustes.click("#aj-exportar-respaldo")
        ruta_respaldo = descarga_resp.value.path()
        respaldo = json.loads(Path(ruta_respaldo).read_text(encoding="utf-8"))
        check("respaldo con formato 3 y 1 producto",
              respaldo.get("formato") == "price-signal-respaldo" and respaldo.get("version") == 3 and len(respaldo.get("productos", [])) == 1)

        # 8b. Tienda más barata: con una segunda tienda más barata, el detalle la señala
        popup.click('.pestana[data-pestana="watchlist"]')
        pid = listar()[0]["id"]
        probador.evaluate("([id, url]) => window.enviar({tipo:'agregar-tienda', id, url})", [pid, f"{url_base}/otra"])
        popup.reload()
        popup.wait_for_selector(".fila", timeout=20000)
        popup.click(".fila")
        popup.wait_for_selector("#vista-detalle:not([hidden])")
        popup.wait_for_function("() => document.querySelectorAll('#vista-detalle .tienda').length === 2", timeout=20000)
        check("detalle muestra el precio de la tienda más barata ($3,500.00)", "350000" in solo_digitos(popup.inner_text("#vista-detalle .precio")))
        check("el detalle nombra la tienda más barata", popup.locator("#vista-detalle .mas-barato").count() == 1)
        fila = popup.locator("#vista-detalle .tienda.mas-barato-fila")
        # text_content: la etiqueta se muestra en mayúsculas por CSS, y inner_text lo reflejaría.
        check("la fila más barata lleva la etiqueta Más barato",
              fila.count() == 1 and "350000" in solo_digitos(fila.text_content()) and "Más barato" in fila.text_content(),
              f"filas={fila.count()}")
        popup.click("#vista-detalle .boton.pequeno")
        popup.wait_for_selector("#vista-lista:not([hidden])")

        # 9. Eliminar (con confirmación) y restaurar desde el respaldo en la página de ajustes
        popup.click(".fila")
        popup.click("#vista-detalle .acciones .boton.peligro")
        popup.click("#vista-detalle .acciones .boton.peligro")
        popup.wait_for_selector("#vacio:not([hidden])", timeout=10000)
        check("eliminar con doble confirmación deja la lista vacía", len(listar()) == 0)
        ajustes.set_input_files("#aj-importar", ruta_respaldo)
        ajustes.wait_for_function("() => document.querySelector('#aviso')?.textContent.includes('Importados')", timeout=15000)
        check("cargar respaldo restaura el producto", len(listar()) == 1)
        popup.reload()
        popup.wait_for_selector(".fila", timeout=10000)
        check("producto importado muestra 'Sin precio' hasta la próxima revisión",
              "Sin precio" in popup.inner_text(".fila .precio"), popup.inner_text(".fila"))

        # 10. Captura pendiente: el popup abre en Capturar y guarda con el anclaje elegido
        probador.evaluate(
            "(url) => chrome.storage.session.set({'captura:77': {url: url, anclajes: ["
            "{selector: '.precio', shadow: [], etiqueta: 'Audífonos Demo', moneda: 'MXN'},"
            "{selector: 'h1', shadow: [], etiqueta: '', moneda: null}], t: Date.now()}})",
            f"{url_base}/producto?v=2",
        )
        popup2 = ctx.new_page()
        popup2.set_viewport_size({"width": 400, "height": 580})
        popup2.on("pageerror", lambda e: errores.append(f"pageerror2: {e}"))
        popup2.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        popup2.wait_for_selector("#bloque-pendiente:not([hidden])", timeout=10000)
        check("captura pendiente abre la pestaña Capturar", popup2.is_visible("#panel-capturar"))
        check("ofrece elegir entre 2 precios", popup2.locator('#pendiente-opciones input[name="ancla"]').count() == 2)
        popup2.fill("#form-guardar input[name='objetivo']", "5000")
        popup2.click("#form-guardar button[type='submit']")
        popup2.wait_for_selector("#panel-watchlist:not([hidden])", timeout=40000)
        check("captura guardada crea un segundo producto", len(listar()) == 2)
        sesion = probador.evaluate("() => chrome.storage.session.get(null)")
        check("la captura pendiente se borra al guardar", "captura:77" not in sesion)

        # 11. Reordenar arrastrando (orden manual)
        antes = [p["tiendas"][0]["url"] for p in sorted(listar(), key=lambda x: x["orden"])]
        popup2.drag_and_drop(".fila >> nth=1", ".fila >> nth=0")
        popup2.wait_for_timeout(800)
        despues = [p["tiendas"][0]["url"] for p in sorted(listar(), key=lambda x: x["orden"])]
        check("arrastrar invierte el orden guardado", despues == list(reversed(antes)), f"{antes} -> {despues}")

        # 12. Sin errores de consola en el recorrido
        check("sin errores de script ni de consola", not errores, " | ".join(errores[:5]))

        ctx.close()
    servidor.shutdown()

    total = len(base.resultados)
    ok = sum(base.resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
