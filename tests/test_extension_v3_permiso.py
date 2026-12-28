"""Prueba del permiso de sitio desde la pestaña de la extensión (permiso.html).

Desde el popup no se pide el permiso: se guarda la acción pendiente y se abre una pestaña propia.
El permiso real no se puede aceptar en Chromium sin ventana, así que aquí se simula con
chrome.permissions.request en la página de permiso. Lo demás (guardar, rechazar, limpiar) es real.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_permiso.py
"""
import sys
import tempfile

import v3_comun as comun
from v3_comun import verificar, resultados
from playwright.sync_api import sync_playwright


def paginas_de_permiso(ctx):
    return [q for q in ctx.pages if "permiso.html" in q.url]


def main():
    comun.preparar_extension()
    servidor, puerto = comun.iniciar_servidor()
    origen = f"https://127.0.0.1:{puerto}"   # sitio sin permiso concedido en la copia de pruebas
    args = [
        f"--disable-extensions-except={comun.EXT}",
        "--lang=es-ES",
        f"--load-extension={comun.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--ignore-certificate-errors",
    ]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-permiso-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def listar():
            return probador.evaluate("() => window.enviar({tipo:'listar'})")["productos"]

        def pendiente():
            return probador.evaluate("() => chrome.storage.session.get('permisoPendiente')").get("permisoPendiente")

        pop = ctx.new_page()
        pop.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        pop.wait_for_selector("#vacio", state="visible", timeout=15000)
        pop.click('.pestana[data-pestana="capturar"]')
        pop.fill('#form-enlace input[name="url"]', f"{origen}/producto")
        pop.click('#form-enlace button[type="submit"]')
        pop.wait_for_timeout(1500)

        abiertas = paginas_de_permiso(ctx)
        verificar("sin permiso se abre la pestaña de permiso", len(abiertas) == 1,
                  str([q.url for q in ctx.pages]))
        verificar("el producto no se guarda antes de conceder", len(listar()) == 0)
        verificar("la acción pendiente queda guardada", pendiente() and pendiente()["origen"] == origen, str(pendiente()))

        # Rechazar: no se guarda nada y la acción pendiente se borra
        url_permiso = abiertas[0].url
        abiertas[0].close()
        rechazo = ctx.new_page()
        rechazo.add_init_script("chrome.permissions.request = async () => false;")
        rechazo.goto(url_permiso)
        rechazo.click("#conceder")
        rechazo.wait_for_function("() => document.querySelector('#estado').dataset.tipo === 'error'", timeout=10000)
        verificar("rechazar muestra el aviso de sin permiso", "Sin permiso" in rechazo.inner_text("#estado"),
                  rechazo.inner_text("#estado"))
        verificar("rechazar no guarda el producto", len(listar()) == 0)
        verificar("rechazar borra la acción pendiente", pendiente() is None, str(pendiente()))
        rechazo.close()

        # Conceder: se vuelve a intentar desde el popup y se termina en la pestaña de permiso
        pop.click('#form-enlace button[type="submit"]')
        pop.wait_for_timeout(1500)
        abiertas = paginas_de_permiso(ctx)
        verificar("el popup vuelve a abrir la pestaña de permiso", len(abiertas) == 1)
        url_permiso = abiertas[0].url
        abiertas[0].close()
        concede = ctx.new_page()
        concede.add_init_script("chrome.permissions.request = async () => true;")
        concede.goto(url_permiso)
        concede.click("#conceder")
        concede.wait_for_function("() => document.querySelector('#estado').dataset.tipo === 'ok'", timeout=20000)
        productos = listar()
        verificar("conceder guarda el producto pendiente",
                  len(productos) == 1 and productos[0]["tiendas"][0]["url"] == f"{origen}/producto", str(len(productos)))
        verificar("conceder borra la acción pendiente", pendiente() is None, str(pendiente()))
        concede.close()
        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
