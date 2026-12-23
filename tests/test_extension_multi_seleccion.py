"""Extensión: elegir varios precios de una misma página con el selector visual.

La página de prueba se sirve con interceptación de Playwright (dominio ficticio por HTTPS),
así que no hace falta servidor ni certificado. La copia de la extensión de la prueba recibe
permiso para ese dominio; extension-chrome/ no cambia.
"""
import asyncio
import sys

from playwright.async_api import async_playwright

from comun import FIXTURES, Pruebas, extension_cargada

DOMINIO = "https://prueba.local"


async def main():
    P = Pruebas()
    async with async_playwright() as p:
        async with extension_cargada(p, hosts_extra=[f"{DOMINIO}/*"]) as (ctx, sw, ext_id):
            html = (FIXTURES / "multi.html").read_bytes()

            async def servir(ruta):
                await ruta.fulfill(body=html, content_type="text/html; charset=utf-8")

            await ctx.route(f"{DOMINIO}/**", servir)
            await sw.evaluate("() => chrome.storage.local.set({ seguidos: [] })")

            pop = await ctx.new_page()
            await pop.goto(f"chrome-extension://{ext_id}/popup.html")
            # En esta prueba no hay clic del usuario que conceda el permiso; se acepta de forma simulada.
            await pop.evaluate("() => { chrome.permissions.request = async () => true; }")

            pagina = await ctx.new_page()
            await pagina.set_viewport_size({"width": 1000, "height": 700})
            await pagina.goto(f"{DOMINIO}/multi.html")
            await pagina.bring_to_front()
            tab_id = await pop.evaluate(
                "async () => (await chrome.tabs.query({})).find(t => t.url && t.url.includes('prueba.local')).id")
            await pop.evaluate("(id) => chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] })", tab_id)
            await pagina.wait_for_timeout(400)

            async def clic(selector):
                caja = await pagina.locator(selector).bounding_box()
                await pagina.mouse.move(caja["x"] + 3, caja["y"] + 3)
                await pagina.wait_for_timeout(120)
                await pagina.mouse.click(caja["x"] + 3, caja["y"] + 3)
                await pagina.wait_for_timeout(700)

            await clic("#p-uno")
            await clic("#p-dos")
            seg = await pop.evaluate("() => chrome.storage.local.get('seguidos').then(r => r.seguidos || [])")
            P.afirmar(len(seg) == 2, f"dos clics en la misma página guardan dos precios ({[(s['precio'], s['selector']) for s in seg]})")

            await clic("#p-uno")  # el mismo precio otra vez
            seg2 = await pop.evaluate("() => chrome.storage.local.get('seguidos').then(r => r.seguidos || [])")
            P.afirmar(len(seg2) == 2, "el mismo precio no se duplica")

            P.afirmar(await pagina.locator("[data-price-signal]").count() == 1, "el panel sigue abierto tras repetir")
            await pagina.keyboard.press("Escape")
            await pagina.wait_for_timeout(400)
            P.afirmar(await pagina.locator("[data-price-signal]").count() == 1, "el primer Esc muestra el resumen")
            await pagina.keyboard.press("Escape")
            await pagina.wait_for_timeout(300)
            P.afirmar(await pagina.locator("[data-price-signal]").count() == 0, "el segundo Esc cierra")
    return P.terminar()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
