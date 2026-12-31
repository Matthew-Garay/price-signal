"""Tiendas difíciles: las que abren bien en el navegador y rechazan una petición simple, y las páginas que no caben
en el caso fácil (precio tardío, página pesada, oferta con precio tachado, producto retirado).

Regresión: con el precio en pantalla y elegido con el cursor, la tienda quedaba en «Error» o «Bloqueado» sin ningún
dato, porque la extensión volvía a pedir la página por su cuenta.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_tiendas.py
"""
import sys
import tempfile
import time

import v3_comun as comun
from v3_comun import PETICIONES, verificar, resultados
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
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-tiendas-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 900, "height": 700})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{sw.url.split('/')[2]}/probador.html")

        def msg(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        def tienda_de(ruta):
            return next((t for x in msg({"tipo": "listar"})["productos"] for t in x["tiendas"] if t["url"] == base + ruta), None)

        def describir(tienda):
            return f"{tienda['estado']} / {tienda['motivo']} / {(tienda.get('ultimo') or {}).get('minor')}"

        # 1. Enlace pegado
        for ruta, estado, minor, texto in [
            ("/cortada", "ok", 129900, "la tienda corta la petición simple: se lee en el navegador"),
            ("/negada", "ok", 129900, "la tienda responde 403 a la petición simple: se lee en el navegador"),
            ("/vetada", "bloqueado", None, "la tienda responde 403 también al navegador: queda bloqueada, sin precio"),
            ("/retirada", "error", None, "producto retirado (404): no se toma el precio de un recomendado"),
            ("/tardia", "ok", 129900, "el precio aparece 5 s después de cargar"),
            ("/pesada", "ok", 129900, "página de 2.6 MB"),
        ]:
            msg({"tipo": "agregar", "datos": {"url": base + ruta}})
            tienda = tienda_de(ruta)
            verificar(texto, tienda["estado"] == estado and (tienda.get("ultimo") or {}).get("minor") == minor, describir(tienda))

        # 2. Precio elegido con el cursor: sale de la pestaña abierta, sin pedir nada a la tienda
        def capturar(ruta, anuncio=""):
            pagina = ctx.new_page()
            pagina.goto(base + ruta + anuncio)
            pagina.bring_to_front()
            PETICIONES.clear()
            msg({"tipo": "iniciar-captura"})
            pagina.wait_for_timeout(500)
            comun.clic_en(pagina, "document.querySelector('.importe')")
            pagina.keyboard.press("Escape")
            pagina.wait_for_timeout(400)
            pagina.keyboard.press("Enter")
            fin = time.time() + 15
            while time.time() < fin:
                tienda = tienda_de(ruta)
                if tienda and tienda["estado"] != "pendiente":
                    break
                time.sleep(0.3)
            pagina.close()
            return tienda

        tienda = capturar("/negada?talla=27")
        verificar("captura en una tienda que responde 403: guarda el precio elegido",
                  tienda["estado"] == "ok" and tienda["ultimo"]["minor"] == 129900, describir(tienda))
        verificar("la captura no vuelve a pedir la página", ("/negada", "simple") not in PETICIONES, str(PETICIONES))
        tienda = capturar("/oferta")
        verificar("captura en una oferta: guarda el precio elegido (1299) y no el tachado (1899)",
                  tienda["estado"] == "ok" and tienda["ultimo"]["minor"] == 129900, describir(tienda))

        # Un anuncio cambia sus parámetros en cada clic: es la misma página, así que no se crea otro producto.
        antes = len(msg({"tipo": "listar"})["productos"])
        tienda = capturar("/oferta", "?utm_source=google&gclid=Cj0abc")
        verificar("capturar el mismo producto desde un anuncio no lo duplica",
                  len(msg({"tipo": "listar"})["productos"]) == antes and tienda["estado"] == "ok", describir(tienda))

        # 3. Abrir y cerrar la página de un producto seguido, con la cola ocupada, no cambia su estado
        msg({"tipo": "agregar", "datos": {"url": f"{base}/producto"}})
        antes = describir(tienda_de("/producto"))
        ocupada = next(x["id"] for x in msg({"tipo": "listar"})["productos"] if x["tiendas"][0]["url"] == f"{base}/cortada")
        probador.evaluate("(id) => { window.enviar({ tipo: 'revisar', id }); }", ocupada)
        pagina = ctx.new_page()
        pagina.goto(f"{base}/producto")
        pagina.wait_for_timeout(300)
        pagina.close()
        msg({"tipo": "revisar", "id": ocupada})   # espera a que la cola termine
        verificar("abrir y cerrar la página de un producto seguido no lo deja en error",
                  antes == describir(tienda_de("/producto")), describir(tienda_de("/producto")))
        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
