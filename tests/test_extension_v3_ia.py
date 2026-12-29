"""IA opcional en ajustes: el interruptor y la clave se guardan en este equipo, la clave nunca vuelve a la página y
una clave con formato inválido se rechaza sin tocar la que ya estaba guardada. Los textos esperados salen de
_locales/es/messages.json. No hace lecturas de precios: no llama a la API de Anthropic (eso no se verifica aquí).

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_ia.py
"""
import json
import sys
import tempfile
import time

import v3_comun as comun
from v3_comun import verificar, resultados
from playwright.sync_api import sync_playwright

CLAVE_FALSA = "sk-ant-prueba-de-formato-0000000000"
CLAVE_CORTA = "corta"


def mensajes(idioma="es"):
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
    args = [
        f"--disable-extensions-except={comun.EXT}",
        "--lang=es-ES",
        f"--load-extension={comun.EXT}",
    ]
    textos = mensajes("es")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-ia-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 900, "height": 900})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        base = f"chrome-extension://{ext_id}"
        probador = ctx.new_page()
        probador.goto(f"{base}/probador.html")

        def enviar(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        def abrir_ajustes():
            pagina = ctx.new_page()
            pagina.goto(f"{base}/interfaz/ajustes.html")
            pagina.wait_for_load_state("networkidle")
            pagina.wait_for_timeout(600)
            return pagina

        # 1. Al principio: apagada y sin clave.
        estado = enviar({"tipo": "ia"})
        verificar("sin configurar, la IA está apagada y sin clave",
                  estado.get("ok") is True and estado.get("activa") is False and estado.get("tieneClave") is False,
                  str(estado))
        ajustes = abrir_ajustes()
        verificar("la página muestra que no hay clave guardada",
                  esperar_texto(ajustes, "#ia-estado", textos["ia_sin_clave"]),
                  ajustes.text_content("#ia-estado") or "")
        verificar("el interruptor de IA está apagado", ajustes.is_checked("#ia-activa") is False)

        # 2. Una clave con formato inválido se rechaza y el campo conserva lo escrito.
        ajustes.fill("#ia-clave", CLAVE_CORTA)
        ajustes.click("#ia-guardar")
        ajustes.wait_for_timeout(500)
        verificar("una clave corta se rechaza", enviar({"tipo": "ia"}).get("tieneClave") is False)
        verificar("el campo conserva la clave escrita tras el rechazo", ajustes.input_value("#ia-clave") == CLAVE_CORTA)

        # 3. Clave válida y activación: se guardan, el campo se vacía y la clave no aparece en la página.
        ajustes.fill("#ia-clave", CLAVE_FALSA)
        ajustes.click("#ia-guardar")
        verificar("con clave válida, el estado pasa a clave guardada",
                  esperar_texto(ajustes, "#ia-estado", textos["ia_con_clave"]),
                  ajustes.text_content("#ia-estado") or "")
        verificar("el campo se vacía tras guardar", ajustes.input_value("#ia-clave") == "")
        ajustes.check("#ia-activa")
        ajustes.wait_for_timeout(500)
        verificar("la clave no aparece en el HTML de la página", CLAVE_FALSA not in ajustes.content())

        # 4. El service worker lo sabe, sin devolver la clave.
        estado = enviar({"tipo": "ia"})
        verificar("el service worker guarda activa y tieneClave",
                  estado.get("activa") is True and estado.get("tieneClave") is True, str(estado))
        verificar("el mensaje de estado no contiene la clave", CLAVE_FALSA not in json.dumps(estado))

        # 5. Tras recargar, el interruptor y el estado se conservan.
        ajustes.reload()
        ajustes.wait_for_load_state("networkidle")
        ajustes.wait_for_timeout(600)
        verificar("tras recargar, el interruptor sigue activo", ajustes.is_checked("#ia-activa") is True)
        verificar("tras recargar, el estado sigue indicando clave guardada",
                  esperar_texto(ajustes, "#ia-estado", textos["ia_con_clave"]))

        # 6. Borrar la clave: el estado vuelve a sin clave y el interruptor no cambia.
        ajustes.click("#ia-borrar")
        verificar("borrar la clave muestra que no hay clave",
                  esperar_texto(ajustes, "#ia-estado", textos["ia_sin_clave"]),
                  ajustes.text_content("#ia-estado") or "")
        verificar("borrar la clave no apaga el interruptor", ajustes.is_checked("#ia-activa") is True)
        estado = enviar({"tipo": "ia"})
        verificar("el service worker ya no tiene clave", estado.get("tieneClave") is False, str(estado))

        ajustes.close()
        ctx.close()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
