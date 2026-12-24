"""Extensión 2.6: respaldo de productos seguidos (guardar y cargar) y ausencia de búsqueda en Mercado Libre.

Usa copias de extension-chrome/ y datos de prueba. Cada caso de importación empieza con una instalación limpia,
salvo cuando la prueba depende del contenido anterior.
"""
import asyncio
import json
import sys
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright

from comun import EXTENSION, Pruebas, extension_cargada


def seguido(i, url=None, precio=None):
    return {"id": str(i), "url": url or f"https://ejemplo.com/producto-{i}", "tienda": "ejemplo.com", "selector": "",
            "nombre": f"Producto de prueba {i}", "precio": precio or 1000 + i, "objetivo": None, "tags": ["prueba"],
            "historial": [{"t": 1700000000000, "p": precio or 1000 + i}], "revisadoEn": 1700000000000, "error": ""}


def escribir(carpeta: Path, nombre: str, contenido) -> Path:
    ruta = carpeta / nombre
    ruta.write_text(contenido if isinstance(contenido, str) else json.dumps(contenido, ensure_ascii=False), encoding="utf-8")
    return ruta


async def abrir_ajustes(ctx, ext_id):
    pg = await ctx.new_page()
    await pg.set_viewport_size({"width": 380, "height": 580})
    await pg.goto(f"chrome-extension://{ext_id}/popup.html")
    await pg.wait_for_timeout(600)
    await pg.click("[data-tab=ajustes]")
    await pg.wait_for_timeout(200)
    return pg


async def seguidos_guardados(sw):
    return await sw.evaluate("() => chrome.storage.local.get('seguidos').then(r => r.seguidos || [])")


async def main():
    P = Pruebas()
    carpeta = Path(tempfile.mkdtemp(prefix="ps-respaldo-"))

    # --- Estáticas: la búsqueda de Mercado Libre ya no existe en la extensión ---
    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    P.afirmar("api.mercadolibre.com" not in json.dumps(manifest), "el manifest ya no pide permiso para la API de Mercado Libre")
    P.afirmar(manifest["version"] == "2.6.0", f"versión 2.6.0 (dio {manifest['version']})")
    codigo = "\n".join((EXTENSION / n).read_text(encoding="utf-8") for n in ("background.js", "popup.js", "popup.html"))
    P.afirmar("api.mercadolibre.com" not in codigo and "form-buscar" not in codigo, "no quedan llamadas ni formularios de búsqueda")

    async with async_playwright() as p:
        # --- Guardar respaldo ---
        async with extension_cargada(p) as (ctx, sw, ext_id):
            await sw.evaluate("(lista) => chrome.storage.local.set({ seguidos: lista })", [seguido(1), seguido(2)])
            await asyncio.sleep(0.3)
            pg = await abrir_ajustes(ctx, ext_id)
            async with pg.expect_download() as descarga:
                await pg.click("#exportar-respaldo")
            d = await descarga.value
            ruta = carpeta / "respaldo-guardado.json"
            await d.save_as(str(ruta))
            datos = json.loads(ruta.read_text(encoding="utf-8"))
            P.afirmar(datos.get("formato") == "price-signal-respaldo" and datos.get("version") == 1, "el respaldo tiene formato y versión")
            P.afirmar(len(datos.get("seguidos", [])) == 2, f"el respaldo incluye los 2 productos ({len(datos.get('seguidos', []))})")

        # --- Cargar en una instalación limpia ---
        async with extension_cargada(p) as (ctx, sw, ext_id):
            P.afirmar(await seguidos_guardados(sw) == [], "instalación limpia: sin productos antes de cargar")
            pg = await abrir_ajustes(ctx, ext_id)
            await pg.set_input_files("#importar-respaldo", str(ruta))
            await pg.wait_for_timeout(700)
            cargados = await seguidos_guardados(sw)
            P.afirmar(len(cargados) == 2, f"cargar el respaldo restaura 2 productos ({len(cargados)})")
            P.afirmar({s["url"] for s in cargados} == {seguido(1)["url"], seguido(2)["url"]}, "se conservan los enlaces")
            P.afirmar(await pg.locator("#aviso-ajustes").inner_text() == "Cargados 2 productos.", "mensaje de carga correcto")

            # Cargar otra vez el mismo archivo no duplica nada
            await pg.set_input_files("#importar-respaldo", str(ruta))
            await pg.wait_for_timeout(700)
            P.afirmar(len(await seguidos_guardados(sw)) == 2, "cargar dos veces no duplica productos")
            P.afirmar("2 ya estaban" in await pg.locator("#aviso-ajustes").inner_text(), "el mensaje cuenta los duplicados")

            # Archivo que no es JSON
            malo = escribir(carpeta, "no-json.json", "esto no es json")
            await pg.set_input_files("#importar-respaldo", str(malo))
            await pg.wait_for_timeout(500)
            P.afirmar("no es JSON válido" in await pg.locator("#aviso-ajustes").inner_text(), "archivo que no es JSON se rechaza con mensaje")

            # JSON de otra aplicación
            ajeno = escribir(carpeta, "ajeno.json", {"formato": "otra-app", "version": 1, "seguidos": []})
            await pg.set_input_files("#importar-respaldo", str(ajeno))
            await pg.wait_for_timeout(500)
            P.afirmar("no es un respaldo de Price Signal" in await pg.locator("#aviso-ajustes").inner_text(), "JSON de otra aplicación se rechaza")
            P.afirmar(len(await seguidos_guardados(sw)) == 2, "los archivos rechazados no cambian la lista")

            # Entradas mezcladas: una válida, una con enlace http y una sin precio
            mezcla = escribir(carpeta, "mezcla.json", {
                "formato": "price-signal-respaldo", "version": 1, "seguidos": [
                    seguido(3),
                    {**seguido(4), "url": "http://inseguro.mx/p"},
                    {**seguido(5), "precio": None, "historial": []},
                ]})
            await pg.set_input_files("#importar-respaldo", str(mezcla))
            await pg.wait_for_timeout(700)
            texto = await pg.locator("#aviso-ajustes").inner_text()
            P.afirmar(len(await seguidos_guardados(sw)) == 3, "de la mezcla solo entra la entrada válida")
            P.afirmar("2 no eran válidos" in texto, f"el mensaje cuenta las entradas no válidas ({texto})")

        # --- Límite de productos seguidos ---
        async with extension_cargada(p) as (ctx, sw, ext_id):
            lleno = escribir(carpeta, "lleno.json", {
                "formato": "price-signal-respaldo", "version": 1,
                "seguidos": [seguido(100 + i) for i in range(16)]})
            pg = await abrir_ajustes(ctx, ext_id)
            await pg.set_input_files("#importar-respaldo", str(lleno))
            await pg.wait_for_timeout(900)
            P.afirmar(len(await seguidos_guardados(sw)) == 15, "el máximo de 15 productos se respeta al cargar")
            P.afirmar("1 no cupieron" in await pg.locator("#aviso-ajustes").inner_text(), "el mensaje avisa de los que no cupieron")

    return P.terminar()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
