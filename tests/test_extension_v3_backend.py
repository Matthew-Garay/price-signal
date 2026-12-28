"""Pruebas e2e del motor de la extensión v3 en Chromium real: alta de producto, lectura JSON-LD,
offscreen, captura con selector visual, ajustes y métricas.

Usa un servidor HTTPS local y una copia temporal de extension-chrome/.
Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_backend.py
"""
import sys
import tempfile

import v3_comun as comun
from v3_comun import ESTADO, Servidor, verificar, resultados, pagina_producto, preparar_extension, iniciar_servidor  # noqa: F401
from playwright.sync_api import sync_playwright


def main():
    preparar_extension()
    servidor, puerto = iniciar_servidor()
    base = f"https://prueba.local:{puerto}"
    perfil = tempfile.mkdtemp(prefix="ps-perfil-")
    args = [
        f"--disable-extensions-except={comun.EXT}",
        f"--load-extension={comun.EXT}",
        "--host-resolver-rules=MAP prueba.local 127.0.0.1",
        "--lang=es-ES",
        "--ignore-certificate-errors",
    ]
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(perfil, channel="chromium", headless=True, args=args)
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        probador = ctx.new_page()
        probador.goto(f"chrome-extension://{ext_id}/probador.html")

        def msg(m):
            return probador.evaluate("(m) => window.enviar(m)", m)

        def listar():
            return msg({"tipo": "listar"})["productos"]

        def buscar(pid):
            return next(p for p in listar() if p["id"] == pid)

        # 1. Alta de producto (JSON-LD, lectura por offscreen)
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/producto", "nombre": "", "objetivo": 4000, "moneda": "MXN"}})
        verificar("agregar devuelve ok", r.get("ok"), str(r))
        pid = r.get("id")
        prod = buscar(pid)
        t0 = prod["tiendas"][0]
        verificar("lectura JSON-LD: 4699 MXN = 469900 minor", t0["ultimo"] and t0["ultimo"]["minor"] == 469900, str(t0.get("ultimo")))
        verificar("estado ok y validado", t0["estado"] == "ok", t0["estado"] + " " + t0["motivo"])
        verificar("nombre tomado del JSON-LD", prod["nombre"] == "Audifonos Demo XM5", prod["nombre"])
        verificar("objetivo guardado en minor (4000 MXN)", prod["objetivo"] == 400000, str(prod["objetivo"]))
        verificar("offscreen cerrado tras la lectura",
                  len(probador.evaluate("() => chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})")) == 0)

        # 2. Baja por debajo del objetivo: alerta de objetivo y nuevo mínimo
        ESTADO.update({"precio": "3999.00", "visible": "$3,999.00"})
        msg({"tipo": "revisar", "id": pid})
        prod = buscar(pid)
        verificar("baja a 3999 registrada", prod["tiendas"][0]["ultimo"]["minor"] == 399900)
        aviso_obj = prod.get("ultimoAviso", {}).get("objetivo")
        verificar("alerta de objetivo registrada", aviso_obj is not None)
        verificar("alerta de nuevo mínimo registrada", prod.get("ultimoAviso", {}).get("nuevo-minimo") is not None)
        marca = aviso_obj["t"] if aviso_obj else None

        # 3. Misma lectura: no repite la alerta de objetivo (histéresis / estado)
        msg({"tipo": "revisar", "id": pid})
        prod = buscar(pid)
        verificar("sin repetir aviso de objetivo con el mismo precio",
                  prod.get("ultimoAviso", {}).get("objetivo", {}).get("t") == marca)

        # 4. Caída mayor a 70 %: por verificar, luego confirmada con segunda lectura
        ESTADO.update({"precio": "900.00", "visible": "$900.00"})
        msg({"tipo": "revisar", "id": pid})
        t1 = buscar(pid)["tiendas"][0]
        verificar("caída >70 % queda por verificar", t1["estado"] == "por verificar", t1["estado"])
        verificar("la lectura sospechosa no entra al historial", t1["serie"][-1][1] == 399900, str(t1["serie"]))
        verificar("la lectura sospechosa queda como pendiente", t1.get("pendiente") == {"p": 90000}, str(t1.get("pendiente")))
        msg({"tipo": "revisar", "id": pid})
        t2 = buscar(pid)["tiendas"][0]
        verificar("segunda lectura confirma la caída", t2["ultimo"]["minor"] == 90000 and t2["serie"][-1][1] == 90000,
                  str(t2["ultimo"]) + " " + str(t2["serie"]))
        verificar("la confirmación limpia el pendiente", t2.get("pendiente") is None)

        # 5. Precio cargado con JavaScript: escala a ventana minimizada
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/js", "moneda": "MXN"}})
        t_js = buscar(r["id"])["tiendas"][0]
        verificar("página con JS: precio leído con ventana minimizada",
                  t_js["ultimo"] and t_js["ultimo"]["minor"] == 249900, f"{t_js['estado']} / {t_js['motivo']}")

        # 6. Captcha: bloqueado, sin escribir $0 ni precio falso
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/captcha"}})
        t_cap = buscar(r["id"])["tiendas"][0]
        verificar("captcha marca bloqueado y no escribe precio", t_cap["estado"] == "bloqueado" and t_cap["ultimo"] is None,
                  f"{t_cap['estado']} {t_cap['ultimo']}")

        # 6b. Redirección a muro de inicio de sesión/verificación (caso Mercado Libre): bloqueado, con motivo claro
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/muro"}})
        t_muro = buscar(r["id"])["tiendas"][0]
        verificar("muro de inicio de sesión marca bloqueado con motivo claro",
                  t_muro["estado"] == "bloqueado" and t_muro["ultimo"] is None and "iniciar sesión" in t_muro["motivo"],
                  f"{t_muro['estado']} / {t_muro['motivo']}")

        # 7. robots.txt: ruta disallow no se lee
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/privado/x"}})
        t_rob = buscar(r["id"])["tiendas"][0]
        verificar("robots.txt bloquea la ruta privada", t_rob["estado"] == "bloqueado" and "robots" in t_rob["motivo"],
                  t_rob["estado"] + " " + t_rob["motivo"])

        # 8. Sin permiso de host: no se descarga
        r = msg({"tipo": "agregar", "datos": {"url": f"https://127.0.0.1:{puerto}/producto"}})
        t_perm = buscar(r["id"])["tiendas"][0]
        verificar("sin permiso de host no se lee", t_perm["estado"] == "sin permiso", t_perm["estado"])

        # 9. Página sin precio: no es ok
        r = msg({"tipo": "agregar", "datos": {"url": f"{base}/sinprecio"}})
        t_sin = buscar(r["id"])["tiendas"][0]
        verificar("página sin precio no queda ok", t_sin["estado"] not in ("ok", "sin verificar"), t_sin["estado"])

        # 10. Selector visual: se inyecta como lo hace el popup (interfaz/punto-y-clic.js). El anclaje elegido
        # queda en la sesión, y el lector del precio (parser.js) lo lee dentro de un shadow root abierto.
        page = ctx.new_page()
        page.goto(f"{base}/picker")
        tab = comun.pestana_id(probador, f"{base}/picker")
        comun.inyectar_selector(probador, tab)
        page.wait_for_timeout(300)
        comun.clic_en(page, "document.getElementById('sh').shadowRoot.querySelector('.sp')")
        page.keyboard.press("Escape")
        page.wait_for_timeout(800)
        capturado = comun.capturas_de(probador).get(f"captura:{tab}") or {}
        anclaje = capturado.get("anclajes") or []
        verificar("selector visual guarda un anclaje", bool(anclaje), str(capturado))
        if anclaje:
            page.add_script_tag(path=str(comun.EXT / "parser.js"))
            lectura = page.evaluate("(a) => PPParser.extraerPrecio(document, {anclajes: a})", anclaje)
            verificar("anclaje en shadow DOM lee 777.00 = 77700",
                      lectura.get("ok") and lectura["precio"]["minor"] == 77700, str(lectura))
            verificar("el anclaje usa shadow", bool(anclaje[0]["shadow"]), str(anclaje))
            # Misma lectura por la ruta de la extensión: pestaña viva -> copia con shadow roots -> cascada offscreen.
            page.bring_to_front()
            pid_picker = msg({"tipo": "agregar", "datos": {"url": f"{base}/picker", "anclajes": anclaje}})["id"]
            r_picker = msg({"tipo": "leer-pestana", "id": pid_picker})
            ultimo_picker = (buscar(pid_picker)["tiendas"][0].get("ultimo") or {}).get("minor")
            verificar("anclaje en shadow DOM se lee por la ruta de la extensión (77700)",
                      r_picker.get("ok") and ultimo_picker == 77700, str(r_picker)[:200] + " " + str(ultimo_picker))
            msg({"tipo": "eliminar", "id": pid_picker})
        page.close()

        # 10b. Tachado por hoja de estilos: la lectura de pestaña viva no debe tomar el precio viejo (800).
        pagina_tachado = ctx.new_page()
        pagina_tachado.goto(f"{base}/tachado-css")
        pagina_tachado.bring_to_front()
        pid_tachado = msg({"tipo": "agregar", "datos": {"url": f"{base}/tachado-css"}})["id"]
        r_tachado = msg({"tipo": "leer-pestana", "id": pid_tachado})
        ultimo_tachado = (buscar(pid_tachado)["tiendas"][0].get("ultimo") or {}).get("minor")
        verificar("precio tachado por CSS no se toma (vigente 100000, no 80000)",
                  r_tachado.get("ok") and ultimo_tachado == 100000, str(r_tachado)[:200] + " " + str(ultimo_tachado))
        msg({"tipo": "eliminar", "id": pid_tachado})
        pagina_tachado.close()

        # 11. Ajustes y limpieza
        ajuste = msg({"tipo": "ajustes", "cambios": {"umbralCaida": 0, "rearme": 99999}})
        verificar("ajustes acotados (umbral mínimo 1, rearme máximo 10080)",
                  ajuste["ajustes"]["umbralCaida"] == 1 and ajuste["ajustes"]["rearme"] == 10080, str(ajuste["ajustes"]))
        m = msg({"tipo": "metricas", "id": pid})
        verificar("métricas devuelven estadísticas", m.get("ok") and m["tiendas"][0]["metricas"]["minimo"] == 90000,
                  str(m)[:300])

        # 6b2. Lectura automática al abrir la página exacta de una tienda seguida; una segunda visita en 30 min no lee
        ESTADO.update({"precio": "2799.00", "visible": "$2,799.00"})
        pagina = ctx.new_page()
        pagina.goto(f"{base}/producto")
        for _ in range(40):
            if buscar(pid)["tiendas"][0]["ultimo"]["minor"] == 279900:
                break
            pagina.wait_for_timeout(250)
        verificar("al abrir la página exacta se lee el precio solo",
                  buscar(pid)["tiendas"][0]["ultimo"]["minor"] == 279900, str(buscar(pid)["tiendas"][0].get("ultimo")))
        ESTADO.update({"precio": "2599.00", "visible": "$2,599.00"})
        pagina.goto(f"{base}/producto")
        pagina.wait_for_timeout(4000)
        verificar("una segunda visita en menos de 30 min no vuelve a leer",
                  buscar(pid)["tiendas"][0]["ultimo"]["minor"] == 279900, str(buscar(pid)["tiendas"][0].get("ultimo")))
        pagina.close()
        ESTADO.update({"precio": "3999.00", "visible": "$3,999.00"})

        # 6c. Leer desde la pestaña abierta: se lee la página exacta de la tienda que el usuario tiene abierta
        ESTADO.update({"precio": "2999.00", "visible": "$2,999.00"})
        pagina = ctx.new_page()
        pagina.goto(f"{base}/producto")
        pagina.bring_to_front()
        r = msg({"tipo": "leer-pestana", "id": pid})
        prod = buscar(pid)
        verificar("leer pestaña abierta registra el precio de la página",
                  r.get("ok") and prod["tiendas"][0]["ultimo"]["minor"] == 299900,
                  str(r)[:200] + " " + str(prod["tiendas"][0].get("ultimo")))
        pagina.goto(f"{base}/otra")
        pagina.bring_to_front()
        r2 = msg({"tipo": "leer-pestana", "id": pid})
        verificar("otra página del mismo sitio no se lee como este producto",
                  r2.get("ok") is False and "exacta" in r2.get("motivo", ""), str(r2)[:200])
        pagina.close()
        ESTADO.update({"precio": "3999.00", "visible": "$3,999.00"})
        msg({"tipo": "eliminar", "id": pid})
        verificar("eliminar quita el producto", all(p["id"] != pid for p in listar()))

        ctx.close()
    servidor.shutdown()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
