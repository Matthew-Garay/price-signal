"""Borradores: lo escrito en el formulario de enlace sobrevive a cerrar la ventana de la extensión. Al guardar el
producto, el borrador se borra y el formulario queda vacío.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_borradores.py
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
        f"--load-extension={comun.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--lang=es-ES",
        "--ignore-certificate-errors",
    ]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-borradores-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        popup_url = f"chrome-extension://{ext_id}/interfaz/popup.html"
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def msg(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        # 1. Escribir sin guardar y cerrar la ventana.
        ventana = ctx.new_page()
        ventana.goto(popup_url)
        ventana.wait_for_timeout(1200)
        ventana.click('.pestana[data-pestana="capturar"]')
        ventana.fill("#form-enlace input[name='url']", f"{base}/css")
        ventana.fill("#form-enlace input[name='objetivo']", "1500")
        ventana.fill("#form-enlace input[name='tags']", "audio, sony")
        ventana.wait_for_timeout(400)
        ventana.close()

        # 2. Volver a abrir la ventana: lo escrito sigue ahí.
        ventana = ctx.new_page()
        ventana.goto(popup_url)
        ventana.wait_for_timeout(1200)
        ventana.click('.pestana[data-pestana="capturar"]')
        verificar("la dirección escrita sigue al volver a abrir la ventana",
                  ventana.input_value("#form-enlace input[name='url']") == f"{base}/css",
                  ventana.input_value("#form-enlace input[name='url']"))
        verificar("el precio objetivo escrito sigue al volver a abrir la ventana",
                  ventana.input_value("#form-enlace input[name='objetivo']") == "1500")
        verificar("las etiquetas escritas siguen al volver a abrir la ventana",
                  ventana.input_value("#form-enlace input[name='tags']") == "audio, sony")

        # 3. Guardar: el producto se crea y el formulario y el borrador quedan vacíos.
        ventana.click("#form-enlace button[type='submit']")
        fin = time.time() + 30
        while time.time() < fin and not any(p["tiendas"] for p in msg({"tipo": "listar"})["productos"]):
            time.sleep(0.5)
        productos = msg({"tipo": "listar"})["productos"]
        verificar("guardar desde el formulario crea el producto", len(productos) == 1, str(len(productos)))
        ventana.wait_for_timeout(800)
        ventana.close()

        ventana = ctx.new_page()
        ventana.goto(popup_url)
        ventana.wait_for_timeout(1200)
        ventana.click('.pestana[data-pestana="capturar"]')
        verificar("después de guardar, el formulario de enlace queda vacío",
                  ventana.input_value("#form-enlace input[name='url']") == "" and
                  ventana.input_value("#form-enlace input[name='objetivo']") == "",
                  ventana.input_value("#form-enlace input[name='url']"))
        ventana.close()

        # 4. Una dirección que no se puede guardar (http) no borra lo escrito: vuelve al formulario y al borrador.
        ventana = ctx.new_page()
        ventana.goto(popup_url)
        ventana.wait_for_timeout(1200)
        ventana.click('.pestana[data-pestana="capturar"]')
        ventana.fill("#form-enlace input[name='url']", "http://inseguro.ejemplo/producto")
        ventana.fill("#form-enlace input[name='objetivo']", "900")
        ventana.click("#form-enlace button[type='submit']")
        ventana.wait_for_timeout(800)
        verificar("una dirección no válida muestra el aviso y deja lo escrito en el formulario",
                  ventana.input_value("#form-enlace input[name='url']") == "http://inseguro.ejemplo/producto",
                  ventana.input_value("#form-enlace input[name='url']"))
        ventana.close()
        ventana = ctx.new_page()
        ventana.goto(popup_url)
        ventana.wait_for_timeout(1200)
        ventana.click('.pestana[data-pestana="capturar"]')
        verificar("y sigue ahí al volver a abrir la ventana",
                  ventana.input_value("#form-enlace input[name='objetivo']") == "900",
                  ventana.input_value("#form-enlace input[name='objetivo']"))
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
