"""Detección al navegar: al visitar una página de producto de otra tienda, la extensión sugiere
vincularla al producto que ya sigues. Solo cuenta datos estructurados (JSON-LD o microdatos); una página
sin datos estructurados no genera sugerencia. Con el ajuste apagado no se sugiere nada.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_deteccion.py
"""
import sys
import tempfile
import time

import v3_comun as comun
from v3_comun import verificar, resultados
from playwright.sync_api import sync_playwright


def main():
    comun.preparar_extension()
    servidor, puerto = comun.iniciar_servidor()
    base = f"https://prueba.local:{puerto}"
    args = [
        f"--disable-extensions-except={comun.EXT}",
        "--lang=es-ES",
        f"--load-extension={comun.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--ignore-certificate-errors",
    ]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-deteccion-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def listar():
            return probador.evaluate("() => window.enviar({tipo:'listar'})")["productos"]

        def sugerencias():
            return probador.evaluate("() => chrome.storage.session.get('sugerencias')").get("sugerencias", [])

        def visitar(ruta, espera=3):
            pagina = ctx.new_page()
            pagina.goto(f"{base}{ruta}")
            pagina.wait_for_timeout(espera * 1000)
            pagina.close()

        # Producto que ya sigues (tienda de referencia)
        a = probador.evaluate("([u]) => window.enviar({tipo:'agregar', datos:{url:u, moneda:'MXN'}})", [f"{base}/producto"])
        id_a = a["id"]

        # 1. Página sin datos estructurados: no se sugiere aunque tenga un precio visible
        visitar("/js", espera=4)
        verificar("página sin datos estructurados no genera sugerencia", len(sugerencias()) == 0, str(sugerencias()))

        # 2. Página de otra tienda del mismo producto (mismo nombre en JSON-LD): se sugiere
        visitar("/otra")
        s = sugerencias()
        verificar("página de otra tienda del mismo producto genera una sugerencia",
                  len(s) == 1 and s[0]["productoId"] == id_a, str(s))
        verificar("la insignia cuenta la sugerencia",
                  probador.evaluate("() => chrome.action.getBadgeText({})") == "1")

        # 3. La página de una tienda ya seguida no genera sugerencia
        visitar("/producto")
        verificar("una tienda ya seguida no genera sugerencia", len(sugerencias()) == 1)

        # 4. Con el ajuste apagado no se sugiere nada (página nueva para no depender de la lista)
        probador.evaluate("() => window.enviar({tipo:'ajustes', cambios:{sugerir:false}})")
        visitar("/otra?v=2")
        verificar("con el ajuste apagado no se sugiere nada", len(sugerencias()) == 1, str(len(sugerencias())))
        probador.evaluate("() => window.enviar({tipo:'ajustes', cambios:{sugerir:true}})")

        # 5. Vincular desde el popup agrega la tienda al producto y quita la sugerencia
        pop = ctx.new_page()
        pop.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        pop.wait_for_selector("#sugerencias:not([hidden])", timeout=15000)
        verificar("el popup muestra el aviso con el producto sugerido",
                  "Audifonos Demo XM5" in pop.inner_text("#sugerencia-texto"), pop.inner_text("#sugerencia-texto"))
        pop.click("#sugerencia-vincular")
        deadline = time.time() + 20
        while time.time() < deadline and len(listar()[0]["tiendas"]) < 2:
            time.sleep(0.5)
        tiendas = listar()[0]["tiendas"]
        verificar("vincular agrega la tienda al producto (2 tiendas, sin producto nuevo)",
                  len(listar()) == 1 and len(tiendas) == 2, str(len(tiendas)))
        # El popup quita la sugerencia y oculta el aviso después de que la tienda queda guardada.
        deadline = time.time() + 10
        while time.time() < deadline and len(sugerencias()) > 0:
            time.sleep(0.3)
        verificar("vincular quita la sugerencia", len(sugerencias()) == 0, str(sugerencias()))
        pop.wait_for_selector("#sugerencias", state="hidden", timeout=10000)
        verificar("el aviso desaparece tras vincular", pop.is_hidden("#sugerencias"))
        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
