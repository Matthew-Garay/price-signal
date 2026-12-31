"""Idioma de la interfaz: el selector de ajustes cambia los textos de la ventana y de la página de ajustes, aunque
Chrome esté en otro idioma. Chromium corre en español (es-ES). Con "auto" los textos salen en español; al elegir inglés
y francés se ven en ese idioma, y al volver a "auto" regresan al español del navegador. Los textos esperados salen de
_locales/<idioma>/messages.json, no de valores escritos aquí. También cambian los motivos de error y la página de permiso.
Al final cambia la versión de los archivos sin recargar la extensión: debe recargarse sola al abrir la ventana.

Ejecutar desde la raíz del proyecto:  python tests/test_extension_v3_idioma.py
"""
import json
import re
import sys
import tempfile
import time

import v3_comun as comun
from v3_comun import verificar, resultados
from playwright.sync_api import Error as PlaywrightError, sync_playwright


def mensajes(idioma):
    ruta = comun.EXT / "_locales" / idioma / "messages.json"
    return {clave: entrada["message"] for clave, entrada in json.loads(ruta.read_text(encoding="utf-8")).items()}


def esperar_idioma(pagina, idioma, limite=15):
    """Espera a que la página marque ese idioma. Se sondea con una función: la CSP de la extensión impide evaluar cadenas."""
    fin = time.time() + limite
    while time.time() < fin:
        if pagina.evaluate("() => document.documentElement.lang") == idioma:
            return True
        pagina.wait_for_timeout(200)
    raise AssertionError(f"la página no cambió a {idioma}")


def clave_para_comprobar(html, idioma):
    """Primera clave data-i18n de la página que tiene texto distinto en ese idioma y no lleva variables {nombre}."""
    es, otro = mensajes("es"), mensajes(idioma)
    for clave in re.findall(r'data-i18n="([^"]+)"', html):
        if clave in es and clave in otro and es[clave] != otro[clave] and "{" not in otro[clave]:
            return clave
    raise AssertionError(f"la página no tiene una clave traducida a {idioma}")


def main():
    comun.preparar_extension()
    args = [
        f"--disable-extensions-except={comun.EXT}",
        "--lang=es-ES",
        f"--load-extension={comun.EXT}",
    ]
    popup_html = (comun.EXT / "interfaz" / "popup.html").read_text(encoding="utf-8")
    ajustes_html = (comun.EXT / "interfaz" / "ajustes.html").read_text(encoding="utf-8")
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="ps-idioma-"), channel="chromium",
                                                   headless=True, args=args, viewport={"width": 400, "height": 580})
        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=30000)
        ext_id = sw.url.split("/")[2]
        base = f"chrome-extension://{ext_id}"
        probador = ctx.new_page()
        probador.goto(f"{base}/probador.html")

        def enviar(mensaje):
            return probador.evaluate("(m) => window.enviar(m)", mensaje)

        def abrir(ruta, idioma=None):
            pagina = ctx.new_page()
            pagina.goto(f"{base}/{ruta}")
            pagina.wait_for_load_state("networkidle")
            if idioma:
                esperar_idioma(pagina, idioma, 10)
            else:
                pagina.wait_for_timeout(800)
            return pagina

        def texto_de(pagina, clave):
            return (pagina.text_content(f'[data-i18n="{clave}"]') or "").strip()

        # 1. Por defecto, el idioma es automático y el navegador está en español.
        preferencia = enviar({"tipo": "idioma"})
        verificar("por defecto el idioma es automático", preferencia.get("preferencia") == "auto", str(preferencia))
        ajustes = abrir("interfaz/ajustes.html")
        clave_ajustes = clave_para_comprobar(ajustes_html, "en")
        verificar("con automático, la página de ajustes sale en español",
                  texto_de(ajustes, clave_ajustes) == mensajes("es")[clave_ajustes],
                  texto_de(ajustes, clave_ajustes))
        verificar("el selector de idioma muestra automático", ajustes.input_value("#aj-idioma") == "auto")

        # 2. Inglés: la ventana y los ajustes cambian aunque el navegador esté en español.
        cambio = enviar({"tipo": "ajustes", "cambios": {"idioma": "en"}})
        verificar("guardar el idioma inglés responde ok", cambio.get("ok") is True, str(cambio)[:200])
        ventana = abrir("interfaz/popup.html", "en")
        clave_ventana = clave_para_comprobar(popup_html, "en")
        verificar("la ventana sale en inglés aunque el navegador esté en español",
                  texto_de(ventana, clave_ventana) == mensajes("en")[clave_ventana],
                  texto_de(ventana, clave_ventana))
        ventana.close()

        # 3. Desde la página de ajustes se elige francés: la página se recarga en ese idioma.
        ajustes = abrir("interfaz/ajustes.html", "en")
        verificar("la página de ajustes muestra inglés con la preferencia guardada",
                  ajustes.input_value("#aj-idioma") == "en")
        with ajustes.expect_navigation(timeout=15000):
            ajustes.select_option("#aj-idioma", "fr")
        esperar_idioma(ajustes, "fr")
        clave_fr = clave_para_comprobar(ajustes_html, "fr")
        verificar("al elegir francés, la página se recarga en francés",
                  texto_de(ajustes, clave_fr) == mensajes("fr")[clave_fr], texto_de(ajustes, clave_fr))
        verificar("el selector conserva francés tras recargar", ajustes.input_value("#aj-idioma") == "fr")

        # 4. Automático vuelve al idioma del navegador (español).
        with ajustes.expect_navigation(timeout=15000):
            ajustes.select_option("#aj-idioma", "auto")
        esperar_idioma(ajustes, "es")
        verificar("automático vuelve al español del navegador",
                  texto_de(ajustes, clave_ajustes) == mensajes("es")[clave_ajustes],
                  texto_de(ajustes, clave_ajustes))
        ajustes.close()

        # 5. Lo que escribe el service worker (se guarda en español) y la página de permiso también cambian.
        en = mensajes("en")
        enviar({"tipo": "agregar", "datos": {"url": "https://tienda.ejemplo/p", "nombre": "Mesa"}})   # sitio sin permiso
        enviar({"tipo": "ajustes", "cambios": {"idioma": "en"}})
        ventana = abrir("interfaz/popup.html", "en")
        ventana.click("#lista [data-id]")
        estado = ventana.wait_for_selector(".tienda-estado", timeout=5000).inner_text()
        esperado = f"{en['est_sin_permiso']} · {en['frase_falta_permiso'].replace('{sitio}', 'tienda.ejemplo')}"
        verificar("el motivo del error sale en el idioma elegido", estado == esperado, estado)
        ventana.close()
        permiso = abrir("permiso.html?origen=https%3A%2F%2Ftienda.ejemplo", "en")
        verificar("la página de permiso sale en el idioma elegido",
                  texto_de(permiso, "per_titulo") == en["per_titulo"] and permiso.is_enabled("#conceder"),
                  texto_de(permiso, "per_titulo"))
        permiso.close()

        # 6. Los archivos cambian en el disco y nadie pulsa recargar: al abrir la ventana, la extensión se recarga sola.
        # Chrome solo reactiva una extensión de carpeta con el modo de desarrollador encendido, como al cargarla a mano.
        extensiones = ctx.new_page()
        extensiones.goto("chrome://extensions")
        extensiones.evaluate("() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })")
        manifiesto = comun.EXT / "manifest.json"
        datos = json.loads(manifiesto.read_text(encoding="utf-8"))
        manifiesto.write_text(json.dumps({**datos, "version": "9.9.9"}), encoding="utf-8")
        try:
            ctx.new_page().goto(f"{base}/interfaz/popup.html")
        except PlaywrightError:
            pass   # la recarga cierra esta página mientras se abre
        cargada = ""
        fin = time.time() + 15
        while cargada != "9.9.9" and time.time() < fin:
            cargada = extensiones.evaluate("(id) => chrome.developerPrivate.getExtensionInfo(id).then((x) => x.version)", ext_id)
            extensiones.wait_for_timeout(200)
        verificar("con archivos nuevos en el disco, la extensión se recarga sola", cargada == "9.9.9", cargada)
        ventana = abrir("interfaz/popup.html", "en")
        verificar("la recarga conserva el idioma y no se repite", ventana.input_value("#idioma-rapido") == "en"
                  and "recarga" not in ventana.evaluate("() => chrome.storage.local.get()"))

        ctx.close()

    total = len(resultados)
    ok = sum(resultados)
    print(f"\n{ok} de {total} comprobaciones pasan")
    if ok != total:
        sys.exit(1)


if __name__ == "__main__":
    main()
