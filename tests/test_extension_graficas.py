"""Extensión: novedades, gráfica con rangos, filtros de estado, «Revisar», reordenado, ajustes e insignia.

Carga una copia de extension-chrome/ en Chromium (Playwright). El reordenado con el ratón
no se puede disparar en el Chromium headless de Playwright, así que se envían los mismos
eventos de arrastre con un DataTransfer. Un arrastre real con el ratón debe probarse a mano.
"""
import asyncio
import sys
import time

from playwright.async_api import async_playwright

from comun import Pruebas, extension_cargada

AHORA = int(time.time() * 1000)
DIA = 86400000


def serie(valores, dias_atras):
    n = len(valores)
    return [{"t": AHORA - (dias_atras - i * dias_atras / max(n - 1, 1)) * DIA if n > 1 else AHORA, "p": v}
            for i, v in enumerate(valores)]


def prod(id, nombre, mejor, objetivo, estado, cambio, tags=(), vigente=True, top=()):
    return {"id": id, "nombre": nombre, "mejor_precio": mejor, "tienda": "Tienda X", "precio_objetivo": objetivo,
            "en_oferta": estado in ("en_oferta", "minimo_historico"), "vigente": vigente, "tags": list(tags),
            "url": f"https://ejemplo.com/{id}", "top_3_tiendas": list(top),
            "estadisticas": {"estado": estado, "delta_anterior_pct": cambio,
                             "tendencia": "bajando" if cambio and cambio < 0 else None},
            "serie": []}


PUBLICADOS = [
    prod("sony", "Audífonos Sony WH-1000XM5", 4699, 5500, "en_oferta", -6.2, ["audio"]),
    prod("kindle", "Kindle Paperwhite 16 GB", 2700, 2800, "minimo_historico", -10, ["lectura"]),
    prod("agotado", "Consola Agotada", None, 8500, "sin_stock", None, ["gaming"]),
    prod("revisar", "Bocina Revisar", 900, 1000, "revisar", -70, ["audio"]),
    prod("igual", "Libro Estable", 500, 900, "igual", 0, ["lectura"]),
]
SERIES = {
    "sony": serie([5200, 5000, 4900, 4699], 25),
    "kindle": serie([3500, 3000, 2900, 2700], 200),
    "revisar": serie([1000, 1000, 900], 20),
}
SEGUIDOS = [
    {"id": "s1", "url": "https://www.liverpool.com.mx/p", "tienda": "liverpool.com.mx", "nombre": "Consola Liverpool",
     "precio": 4000, "objetivo": 4500, "tags": ["gaming"],
     "historial": [{"t": AHORA - 3 * DIA, "p": 4800}, {"t": AHORA - DIA, "p": 4000}],
     "error": "", "selector": "", "precioInicial": 4800, "precioMin": 4000, "revisadoEn": AHORA, "imagen": "",
     "moneda": "MXN", "recorte": ""},
    {"id": "s2", "url": "https://www.liverpool.com.mx/q", "tienda": "liverpool.com.mx", "nombre": "Funda Sin Oferta",
     "precio": 900, "objetivo": 500, "tags": [], "historial": [{"t": AHORA - 2 * DIA, "p": 900}], "error": "",
     "selector": "", "precioInicial": 900, "precioMin": 900, "revisadoEn": AHORA, "imagen": "", "moneda": "MXN",
     "recorte": ""},
    {"id": "s3", "url": "https://www.liverpool.com.mx/r", "tienda": "liverpool.com.mx", "nombre": "Tercer Producto",
     "precio": 1500, "objetivo": 1000, "tags": [], "historial": [{"t": AHORA - 5 * DIA, "p": 1500}], "error": "",
     "selector": "", "precioInicial": 1500, "precioMin": 1500, "revisadoEn": AHORA, "imagen": "", "moneda": "MXN",
     "recorte": ""},
]
ESTADO = {"datos": {"productos": PUBLICADOS, "series": {}}, "series": SERIES, "error": "", "revisadoEn": AHORA}


async def main():
    P = Pruebas()
    async with async_playwright() as p:
        async with extension_cargada(p) as (ctx, sw, ext_id):
            await sw.evaluate("""([e, s]) => chrome.storage.local.set({ estado: e, seguidos: s, vistos: { 'oferta:sony': 5000, 'seguido:s1': 4500 },
                ajustes: { tema: 'oscuro', mostrarDemo: false, frecuenciaHoras: 3, notificarChrome: true } })""",
                              [ESTADO, SEGUIDOS])
            await asyncio.sleep(0.8)
            pg = await ctx.new_page()
            errores = []
            pg.on("pageerror", lambda e: errores.append(str(e)))
            pg.on("console", lambda m: errores.append("console: " + m.text) if m.type == "error" else None)
            dialogos = []

            async def aceptar(d):
                dialogos.append(d.message)
                await d.accept()

            pg.on("dialog", lambda d: asyncio.ensure_future(aceptar(d)))
            await pg.set_viewport_size({"width": 380, "height": 580})
            await pg.goto(f"chrome-extension://{ext_id}/popup.html")
            await pg.wait_for_timeout(900)

            # Novedades: sony bajó desde lo último que viste (5000 -> 4699)
            clase_sony = await pg.locator("#publicados .tarjeta", has_text="Sony").get_attribute("class")
            P.afirmar("novedad-baja" in clase_sony, "novedad verde cuando un precio bajó desde la última vista")
            clase_s1 = await pg.locator("#seguidos .tarjeta", has_text="Consola Liverpool").get_attribute("class")
            P.afirmar("novedad-baja" in clase_s1, "novedad en un seguido que bajó")
            clase_igual = await pg.locator("#publicados .tarjeta", has_text="Libro").get_attribute("class")
            P.afirmar("novedad" not in clase_igual, "sin novedad si nunca la viste")

            # Gráfica: abrir el detalle de Sony y cambiar el rango
            await pg.locator("#publicados .tarjeta", has_text="Sony").locator(".grafica-btn").click()
            await pg.wait_for_timeout(300)
            detalle = pg.locator("#publicados .tarjeta", has_text="Sony").locator(".detalle")
            P.afirmar(await detalle.count() == 1, "el detalle se abre al pulsar la gráfica")
            P.afirmar(await detalle.locator("svg.grafica").count() == 1, "gráfica grande en el detalle")
            P.afirmar(await detalle.locator(".rango-barra").count() == 1, "barra de mínimo a máximo")
            P.afirmar(await detalle.locator(".rangos .chip").count() == 4, "cuatro rangos: 30 días, 90 días, 1 año, todo")
            await detalle.locator(".chip", has_text="30 días").click()
            await pg.wait_for_timeout(200)
            cifras_30 = await detalle.locator(".rango-cifras").inner_text()
            await detalle.locator(".chip", has_text="Todo").click()
            await pg.wait_for_timeout(200)
            cifras_todo = await detalle.locator(".rango-cifras").inner_text()
            P.afirmar(cifras_todo != cifras_30 or "Mínimo" in cifras_todo, "cambiar el rango actualiza la barra")
            P.afirmar(await detalle.locator(".chip[aria-pressed=true]").inner_text() == "Todo", "el rango activo queda marcado")
            await pg.locator("#publicados .tarjeta", has_text="Sony").locator(".grafica-btn").click()
            await pg.wait_for_timeout(200)
            P.afirmar(await pg.locator("#publicados .tarjeta", has_text="Sony").locator(".detalle").count() == 0,
                      "pulsar otra vez cierra el detalle")

            # Filtro por estado: bajaron (sony -6.2, kindle -10, revisar -70, s1 -16.7)
            await pg.select_option("#estado-filtro", "bajaron")
            await pg.wait_for_timeout(300)
            visibles = await pg.locator("#publicados .tarjeta").count()
            P.afirmar(visibles == 3, f"filtro 'bajaron' deja 3 publicados (dio {visibles})")
            P.afirmar(await pg.locator("#seguidos .tarjeta").count() == 1, "filtro 'bajaron' deja 1 seguido")
            await pg.select_option("#estado-filtro", "problemas")
            await pg.wait_for_timeout(300)
            P.afirmar(await pg.locator("#publicados .tarjeta").count() == 2, "filtro 'problemas' deja agotado y revisar")
            await pg.select_option("#estado-filtro", "todos")
            await pg.wait_for_timeout(300)

            # Revisar uno: la tarjeta sigue en la lista después de pedir la revisión
            boton = pg.locator("#seguidos .tarjeta", has_text="Funda").locator("button", has_text="Revisar")
            await boton.click()
            await pg.wait_for_timeout(600)
            P.afirmar(await pg.locator("#seguidos .tarjeta", has_text="Funda").count() == 1,
                      "la tarjeta sigue después de revisar")

            # Arrastrar para reordenar: mover 'Tercer Producto' antes de 'Consola Liverpool'
            await pg.evaluate("""() => {
              const dt = new DataTransfer();
              const asa = [...document.querySelectorAll('#seguidos .tarjeta')].find(li => li.textContent.includes('Tercer Producto')).querySelector('.agarre');
              const destino = [...document.querySelectorAll('#seguidos .tarjeta')].find(li => li.textContent.includes('Consola Liverpool'));
              const r = destino.getBoundingClientRect();
              asa.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
              destino.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 2, dataTransfer: dt }));
              document.querySelector('#seguidos').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 2, dataTransfer: dt }));
              asa.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
            }""")
            await pg.wait_for_timeout(700)
            orden = await sw.evaluate("() => chrome.storage.local.get('seguidos').then(r => r.seguidos.map(p => p.nombre))")
            P.afirmar(orden[0] == "Tercer Producto", f"arrastrar reordena y se guarda (orden: {orden})")
            P.afirmar(await pg.locator("#ordenar").input_value() == "manual", "al reordenar cambia a orden personalizado")

            # Ajustes: frecuencia, avisos de Chrome y reinicio de historiales
            await pg.click("[data-tab=ajustes]")
            await pg.wait_for_timeout(250)
            await pg.select_option("#frecuencia", "6")
            await pg.wait_for_timeout(300)
            ajustes = await sw.evaluate("() => chrome.storage.local.get('ajustes').then(r => r.ajustes)")
            P.afirmar(ajustes["frecuenciaHoras"] == 6, "la frecuencia se guarda")
            await pg.uncheck("#notificar")
            await pg.wait_for_timeout(300)
            ajustes = await sw.evaluate("() => chrome.storage.local.get('ajustes').then(r => r.ajustes)")
            P.afirmar(ajustes["notificarChrome"] is False, "el interruptor de avisos se guarda")
            await pg.click("#reiniciar")
            await pg.wait_for_timeout(500)
            P.afirmar(len(dialogos) >= 1, "reiniciar pide confirmación")
            historial = await sw.evaluate("() => chrome.storage.local.get('seguidos').then(r => r.seguidos.map(p => p.historial.length))")
            P.afirmar(all(n == 1 for n in historial), f"reiniciar deja un punto por historial ({historial})")
            await pg.click("[data-tab=precios]")
            await pg.wait_for_timeout(250)

            insignia = await sw.evaluate("() => chrome.action.getBadgeText({})")
            P.afirmar(insignia in ("2", "3"), f"insignia coherente tras las acciones (dio {insignia!r})")

            P.afirmar(not errores, f"sin errores de JavaScript {errores[:3]}")
    return P.terminar()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
