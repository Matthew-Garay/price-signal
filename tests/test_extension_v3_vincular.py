"""Pegar el enlace de otra tienda y vincularlo a un producto existente desde el formulario de enlace.

Sin elegir "Vincular a", el enlace crea un producto nuevo. Con la opción elegida, se añade como tienda
de ese producto y el producto sigue leyéndose en todas sus tiendas.

Nota: la copia de pruebas solo tiene permiso para prueba.local, así que las dos tiendas usan ese host
con rutas distintas. El flujo de vinculación no depende del dominio.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_vincular.py
"""
import sys
import tempfile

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
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-vincular-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def listar():
            return probador.evaluate("() => window.enviar({tipo:'listar'})")["productos"]

        # Producto A: tienda de referencia
        a = probador.evaluate("([u]) => window.enviar({tipo:'agregar', datos:{url:u, nombre:'Audifonos Demo XM5', moneda:'MXN'}})",
                              [f"{base}/producto"])
        id_a = a["id"]
        verificar("producto A creado con una tienda", len(listar()) == 1 and len(listar()[0]["tiendas"]) == 1)

        pop = ctx.new_page()
        pop.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        pop.wait_for_selector("#vacio", state="hidden", timeout=15000)
        pop.click('.pestana[data-pestana="capturar"]')

        opciones = pop.evaluate("() => [...document.querySelectorAll('#form-enlace select[name=vincular] option')].map(o => o.value)")
        verificar("el formulario de enlace ofrece el producto A en 'Vincular a'", id_a in opciones, str(opciones))

        # Pegar el enlace de la otra tienda y elegir A
        pop.select_option('#form-enlace select[name="vincular"]', id_a)
        pop.fill('#form-enlace input[name="url"]', f"{base}/otra")
        pop.click('#form-enlace button[type="submit"]')
        pop.wait_for_timeout(3000)
        productos = listar()
        verificar("con 'Vincular a' el enlace se añade a A y no crea otro producto", len(productos) == 1, str(len(productos)))
        tiendas = productos[0]["tiendas"] if productos else []
        verificar("A tiene ahora dos tiendas", len(tiendas) == 2, str(len(tiendas)))
        verificar("la nueva tienda es la de /otra", any(t["url"] == f"{base}/otra" for t in tiendas))
        verificar("la nueva tienda tiene precio leído (3,500.00)",
                  any(t.get("ultimo") and t["ultimo"]["minor"] == 350000 for t in tiendas), str(tiendas))

        # Sin elegir producto: el enlace crea un producto nuevo (comportamiento anterior)
        pop.reload()
        pop.wait_for_selector("#vacio", state="hidden", timeout=15000)
        pop.click('.pestana[data-pestana="capturar"]')
        pop.select_option('#form-enlace select[name="vincular"]', "")
        pop.fill('#form-enlace input[name="url"]', f"{base}/js")
        pop.click('#form-enlace button[type="submit"]')
        pop.wait_for_timeout(3000)
        verificar("sin 'Vincular a' el enlace crea un producto aparte", len(listar()) == 2, str(len(listar())))

        # Buscar en otras tiendas: abre las búsquedas seleccionadas en pestañas nuevas (la primera activa)
        paginas_antes = len(ctx.pages)
        pop.reload()
        pop.wait_for_selector(".fila", timeout=15000)
        pop.click('.pestana[data-pestana="watchlist"]')
        pop.click(".fila:has-text(\"Audifonos\")")
        pop.wait_for_selector("#vista-detalle:not([hidden])")
        pop.click('#vista-detalle .acciones button:has-text("Buscar en otras tiendas")')
        pop.click('#vista-detalle button:has-text("Abrir seleccionadas")')
        # Las búsquedas son páginas reales: se espera a que aparezcan las 6 pestañas (hasta 10 s).
        for _ in range(40):
            if len(ctx.pages) - paginas_antes >= 6:
                break
            pop.wait_for_timeout(250)
        nuevas = [q.url for q in ctx.pages[paginas_antes:]]
        verificar("Abrir seleccionadas abre una pestaña por cada tienda marcada (6)", len(nuevas) == 6, str(nuevas))
        verificar("las búsquedas llevan el nombre del producto",
                  all("Audifonos" in u or "Audífonos" in u or "Audifonos%20Demo" in u or "Audifonos+Demo" in u or "Audifonos-Demo" in u for u in nuevas if "google" in u or "mercadolibre" in u or "amazon" in u),
                  str(nuevas))

        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
