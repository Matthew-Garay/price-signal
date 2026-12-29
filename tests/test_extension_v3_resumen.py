"""Ventana de la extensión: selector de idioma rápido, selector CSS en el formulario de enlace y pestaña de métricas.

- Idioma: el selector de la cabecera cambia los textos de la ventana (inglés y de vuelta a español). Los textos
  esperados salen de _locales/<idioma>/messages.json.
- Selector CSS: un selector con sintaxis inválida no guarda nada y avisa; uno válido guarda el producto y lee el
  precio con ese selector (1299.00 en /css).
- Métricas: la pestaña cuenta el producto y muestra las gráficas de estado y de movimiento.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_resumen.py
"""
import json
import sys
import tempfile
import time

import v3_comun as comun
from v3_comun import verificar, resultados
from playwright.sync_api import sync_playwright


def mensajes(idioma):
    ruta = comun.EXT / "_locales" / idioma / "messages.json"
    return {clave: entrada["message"] for clave, entrada in json.loads(ruta.read_text(encoding="utf-8")).items()}


def esperar_texto(pagina, selector, texto, limite=10):
    """Sondea con una función: la CSP de la extensión impide evaluar cadenas."""
    fin = time.time() + limite
    while time.time() < fin:
        if pagina.evaluate("(s) => (document.querySelector(s)?.textContent ?? '').trim()", selector) == texto:
            return True
        pagina.wait_for_timeout(150)
    return False


def main():
    comun.preparar_extension()
    servidor, puerto = comun.iniciar_servidor()
    base_web = f"https://prueba.local:{puerto}"
    args = [
        f"--disable-extensions-except={comun.EXT}",
        f"--load-extension={comun.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--lang=es-ES",
        "--ignore-certificate-errors",
    ]
    es, en = mensajes("es"), mensajes("en")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-resumen-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        base = f"chrome-extension://{ext_id}"
        probador = ctx.new_page()
        probador.goto(f"{base}/probador.html")

        def msg(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        def tienda_de(url):
            for producto in msg({"tipo": "listar"})["productos"]:
                for tienda in producto["tiendas"]:
                    if tienda["url"] == url:
                        return tienda
            return None

        def abrir_ventana():
            pagina = ctx.new_page()
            pagina.goto(f"{base}/interfaz/popup.html")
            pagina.wait_for_load_state("networkidle")
            pagina.wait_for_timeout(800)
            return pagina

        ventana = abrir_ventana()

        # 1. Idioma rápido: por defecto automático (el navegador está en español).
        verificar("el selector de idioma rápido muestra automático", ventana.input_value("#idioma-rapido") == "auto")
        verificar("con automático, la pestaña de métricas sale en español",
                  ventana.text_content('[data-i18n="tab_metricas"]').strip() == es["tab_metricas"])

        # 2. Cambiar a inglés recarga la ventana con los textos en inglés.
        with ventana.expect_navigation(timeout=15000):
            ventana.select_option("#idioma-rapido", "en")
        verificar("al elegir inglés, la pestaña sale en inglés",
                  esperar_texto(ventana, '[data-i18n="tab_metricas"]', en["tab_metricas"]),
                  ventana.text_content('[data-i18n="tab_metricas"]') or "")
        verificar("el selector conserva inglés tras recargar", ventana.input_value("#idioma-rapido") == "en")

        # 3. Selector CSS con sintaxis inválida: no guarda nada y avisa. El formulario está en la pestaña Capturar.
        ventana.click('[data-pestana="capturar"]')
        ventana.wait_for_timeout(300)
        url_css = base_web + "/css"
        ventana.fill('#form-enlace input[name="url"]', url_css)
        ventana.fill('#form-enlace input[name="selector"]', "div[[")
        ventana.click('#form-enlace button[type="submit"]')
        ventana.wait_for_timeout(800)
        verificar("un selector CSS inválido no guarda el producto", tienda_de(url_css) is None)
        verificar("un selector CSS inválido muestra el aviso en inglés",
                  esperar_texto(ventana, "#aviso", en["selector_invalido"]), ventana.text_content("#aviso") or "")

        # 4. Selector CSS válido: se guarda y el precio se lee con ese selector (1299.00 en /css).
        ventana.fill('#form-enlace input[name="selector"]', ".importe")
        ventana.click('#form-enlace button[type="submit"]')
        tienda = None
        fin = time.time() + 60
        while time.time() < fin:
            tienda = tienda_de(url_css)
            if tienda and tienda["estado"] != "pendiente" and tienda.get("ultimo"):
                break
            time.sleep(0.5)
        estado = tienda["estado"] if tienda else "sin tienda"
        minor = (tienda.get("ultimo") or {}).get("minor") if tienda else None
        verificar("el selector CSS válido guarda el producto y lee 1299.00",
                  estado == "ok" and minor == 129900, f"estado={estado} minor={minor}")

        # 5. Métricas: el producto aparece en las cifras y en las gráficas.
        ventana.click('[data-pestana="metricas"]')
        ventana.wait_for_timeout(400)
        verificar("la pestaña de métricas cuenta un producto",
                  esperar_texto(ventana, "#met-productos", "1"), ventana.text_content("#met-productos") or "")
        verificar("la pestaña de métricas cuenta una tienda", ventana.text_content("#met-tiendas") == "1")
        contenido = ventana.text_content("#metricas-contenido") or ""
        verificar("las gráficas tienen el título de estado en inglés", en["met_estados"] in contenido)
        verificar("las gráficas tienen el título de movimiento en inglés", en["met_movimiento"] in contenido)
        verificar("las gráficas dibujan barras", ventana.locator("#metricas-contenido .barra-valor").count() >= 5)

        # 6. Volver a español.
        ventana.click('[data-pestana="watchlist"]')
        with ventana.expect_navigation(timeout=15000):
            ventana.select_option("#idioma-rapido", "es")
        verificar("al elegir español, la pestaña vuelve a salir en español",
                  esperar_texto(ventana, '[data-i18n="tab_metricas"]', es["tab_metricas"]),
                  ventana.text_content('[data-i18n="tab_metricas"]') or "")

        ventana.close()
        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
