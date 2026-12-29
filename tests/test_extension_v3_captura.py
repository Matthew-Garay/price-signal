"""Captura con selector visual, de punta a punta, como lo hace la persona: se inicia la captura desde la extensión,
se elige el precio en la página, se abre la ventana, se guarda desde su formulario y se revisa la tienda.

Dos casos: precio fijo en el HTML (/css) y precio que pinta JavaScript un segundo después (/css-js). En el segundo
la extensión lee la página en una ventana oculta; antes de la corrección esa lectura quedaba en error porque la
propia página disparaba una lectura de vista que se ejecutaba después de cerrar la ventana.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_captura.py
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
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-captura-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def msg(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        def tienda_de(url):
            for producto in msg({"tipo": "listar"})["productos"]:
                for tienda in producto["tiendas"]:
                    if tienda["url"] == url:
                        return tienda
            return None

        for ruta in ["/css", "/css-js"]:
            url = base + ruta
            pagina = ctx.new_page()
            pagina.goto(url)
            pagina.bring_to_front()
            pagina.wait_for_timeout(1800)
            inicio = msg({"tipo": "iniciar-captura"})
            verificar(f"iniciar captura en {ruta} responde ok", inicio.get("ok") is True, str(inicio))
            pagina.wait_for_timeout(500)
            comun.clic_en(pagina, "document.querySelector('.importe')")
            pagina.keyboard.press("Escape")
            pagina.wait_for_timeout(800)
            capturas = [v for k, v in comun.capturas_de(probador).items() if v.get("url") == url]
            verificar(f"el precio elegido queda guardado en {ruta}", bool(capturas) and bool(capturas[0]["anclajes"]),
                      str(capturas)[:200])

            ventana = ctx.new_page()
            ventana.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
            ventana.wait_for_timeout(1200)
            verificar(f"la ventana muestra la captura pendiente ({ruta})", ventana.is_visible("#bloque-pendiente"))
            ventana.fill("#form-guardar input[name='objetivo']", "1000")
            ventana.click("#form-guardar button[type='submit']")

            tienda = None
            fin = time.time() + 60
            while time.time() < fin:
                tienda = tienda_de(url)
                if tienda and tienda["estado"] != "pendiente" and tienda.get("ultimo"):
                    break
                time.sleep(0.5)
            estado = tienda["estado"] if tienda else "sin tienda"
            minor = (tienda.get("ultimo") or {}).get("minor") if tienda else None
            verificar(f"{ruta}: la tienda queda ok con 1299.00 leído por el selector",
                      estado == "ok" and minor == 129900, f"estado={estado} minor={minor} motivo={tienda and tienda.get('motivo')}")
            ventana.close()
            pagina.close()

        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
