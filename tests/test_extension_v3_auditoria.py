"""Pruebas de regresión de la auditoría de la extensión v3. Cada comprobación describe el comportamiento correcto:
JSON-LD no confirmado, AggregateOffer, CLP sin decimales, cf-mitigated, selector visual con precio tachado y
KPI de mínimo con una sola lectura.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_auditoria.py
"""
import json
import ssl
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer

import v3_comun as base
from playwright.sync_api import sync_playwright

RESP = {}


def jsonld(bloque):
    return f'<script type="application/ld+json">{json.dumps(bloque)}</script>'


def pagina(titulo, cuerpo_extra, head=""):
    return f"<!doctype html><html lang='es'><head><meta charset='utf-8'><title>{titulo}</title>{head}</head><body>{cuerpo_extra}</body></html>".encode("utf-8")


RESP["/sin-verificar"] = (200, {}, pagina("Monitor", "<h1>Monitor</h1><p>Precio: $1,299.00</p>",
    jsonld({"@type": "Product", "name": "Monitor", "offers": {"@type": "Offer", "price": "999.00", "priceCurrency": "MXN"}})))
RESP["/agregado"] = (200, {}, pagina("Variantes", "<h1>Variantes</h1><p>Desde $800 hasta $1,500</p>",
    jsonld({"@type": "Product", "name": "Variantes", "offers": {"@type": "AggregateOffer", "lowPrice": "800", "highPrice": "1500", "priceCurrency": "MXN"}})))
RESP["/clp"] = (200, {}, pagina("Cafetera", "<h1>Cafetera</h1><p>Precio: $15.990</p>",
    jsonld({"@type": "Product", "name": "Cafetera", "offers": {"@type": "Offer", "price": "15990", "priceCurrency": "CLP", "availability": "https://schema.org/InStock"}})))
RESP["/cf"] = (200, {"cf-mitigated": "challenge"}, pagina("Producto", "<h1>Producto</h1><p>$4,699.00</p>",
    jsonld({"@type": "Product", "name": "Producto", "offers": {"@type": "Offer", "price": "4699.00", "priceCurrency": "MXN"}})))
RESP["/picker-css"] = (200, {}, pagina("Picker", "<style>.viejo{text-decoration:line-through}</style>"
    "<div><span class='viejo' id='v'>$1,899.00</span> <span id='n'>$1,299.00</span></div>"))
RESP["/producto-simple"] = (200, {}, pagina("Simple", "<h1>Simple</h1><p>$500.00</p>",
    jsonld({"@type": "Product", "name": "Simple", "offers": {"@type": "Offer", "price": "500.00", "priceCurrency": "MXN", "availability": "https://schema.org/InStock"}})))


class H(base.Servidor):
    def do_GET(self):
        ruta = self.path.split("?")[0]
        if ruta in RESP:
            codigo, cabeceras, cuerpo = RESP[ruta]
            self.send_response(codigo)
            for clave, valor in cabeceras.items():
                self.send_header(clave, valor)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(cuerpo)))
            self.end_headers()
            self.wfile.write(cuerpo)
            return
        base.Servidor.do_GET(self)


def iniciar():
    servidor = ThreadingHTTPServer(("127.0.0.1", 0), H)
    contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    contexto.load_cert_chain(base.CERT, base.KEY)
    servidor.socket = contexto.wrap_socket(servidor.socket, server_side=True)
    H.puerto = servidor.server_address[1]
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    return servidor, servidor.server_address[1]


def main():
    base.preparar_extension()
    servidor, puerto = iniciar()
    base_url = f"https://prueba.local:{puerto}"
    args = [
        f"--disable-extensions-except={base.EXT}",
        f"--load-extension={base.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--lang=es-ES",
        "--ignore-certificate-errors",
    ]
    verificar = base.verificar
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-aud-"), channel="chromium", headless=True, args=args)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def msg(m):
            return probador.evaluate("(m) => window.enviar(m)", m)

        def listar():
            return msg({"tipo": "listar"})["productos"]

        def agregar(ruta, datos=None):
            d = {"url": base_url + ruta}
            d.update(datos or {})
            r = msg({"tipo": "agregar", "datos": d})
            return next(p for p in listar() if p["id"] == r["id"])

        # 1. JSON-LD con precio que no aparece en el texto visible no debe guardarse
        p1 = agregar("/sin-verificar")
        t1 = p1["tiendas"][0]
        verificar("JSON-LD no confirmado en el texto visible no entra al historial", t1["ultimo"] is None,
                  f"ultimo={t1['ultimo']} estado={t1['estado']}")

        # 2. AggregateOffer: lowPrice (precio de la variante más barata) no es el precio del producto
        p2 = agregar("/agregado")
        t2 = p2["tiendas"][0]
        verificar("rango AggregateOffer (lowPrice) no se toma como precio", t2["ultimo"] is None,
                  f"ultimo={t2['ultimo']}")

        # 3. Moneda sin decimales: el objetivo se guarda en la unidad correcta
        p3 = agregar("/clp", {"objetivo": 15000})
        verificar("CLP: precio leído 15.990 = 15990 (sin decimales)",
                  p3["tiendas"][0]["ultimo"] and p3["tiendas"][0]["ultimo"]["minor"] == 15990,
                  str(p3["tiendas"][0]["ultimo"]))
        verificar("CLP: objetivo 15000 se guarda como 15000 y no 1500000", p3["objetivo"] == 15000, str(p3["objetivo"]))

        # 4. cf-mitigated en HTTP 200 es un desafío: no se escribe precio
        p4 = agregar("/cf")
        t4 = p4["tiendas"][0]
        verificar("cf-mitigated: 200 con desafío se marca bloqueado y no escribe precio",
                  t4["estado"] == "bloqueado" and t4["ultimo"] is None, f"{t4['estado']} {t4['ultimo']}")

        # 5. Selector visual: un precio tachado con CSS no debe poder elegirse como anclaje.
        # El selector se inyecta igual que desde el popup (interfaz/punto-y-clic.js). El control con un precio
        # sin tachar demuestra que la captura funciona; sin él, un fallo de inyección pasaría en falso.
        def capturar_en(ruta, elemento_js):
            pagina = ctx.new_page()
            pagina.goto(f"{base_url}{ruta}")
            tab = base.pestana_id(probador, f"{base_url}{ruta}")
            base.inyectar_selector(probador, tab)
            pagina.wait_for_timeout(300)
            base.clic_en(pagina, elemento_js)
            # Esc pasa a confirmar y Enter guarda. Si el precio fue rechazado no hay nada que confirmar.
            pagina.keyboard.press("Escape")
            pagina.wait_for_timeout(400)
            pagina.keyboard.press("Enter")
            pagina.wait_for_timeout(800)
            pagina.close()
            guardado = base.tienda_guardada(probador, f"{base_url}{ruta}", esperar_s=4)
            if guardado and guardado["producto"]:
                probador.evaluate("(m) => window.enviar(m)", {"tipo": "eliminar", "id": guardado["producto"]})
            return guardado["anclajes"] if guardado else None

        control = capturar_en("/picker-css", "document.getElementById('n')")
        verificar("control: el selector guarda un precio sin tachar", bool(control), str(control))
        tachado = capturar_en("/picker-css", "document.getElementById('v')")
        verificar("selector visual rechaza un precio tachado por CSS", tachado is None, str(tachado))

        # 6. KPI "Mínimo 30d": con una sola lectura no hay mínimo que comparar
        p6 = agregar("/producto-simple")
        popup = ctx.new_page()
        popup.set_viewport_size({"width": 400, "height": 580})
        popup.goto(f"chrome-extension://{ext_id}/interfaz/popup.html")
        # Con una captura pendiente el popup abre en Capturar: se pasa a Vigilados para leer la lista.
        popup.wait_for_selector("#panel-capturar:not([hidden]), #panel-watchlist:not([hidden])", timeout=20000)
        popup.click('.pestana[data-pestana="watchlist"]')
        popup.wait_for_selector(".fila", timeout=20000)
        popup.wait_for_timeout(500)
        kpi = popup.inner_text("#cifra-minimo")
        lecturas = sum(1 for q in listar() for t in q["tiendas"] for _ in t["serie"])
        verificar("KPI Mínimo 30d no cuenta productos con una sola lectura", kpi == "0", f"kpi={kpi} lecturas={lecturas}")
        popup.close()

        ctx.close()
    servidor.shutdown()

    total = len(base.resultados)
    ok = sum(base.resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
