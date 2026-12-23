"""Extensión: popup con publicados y seguidos, búsqueda, orden, marcado de leídos, insignia y CSV.

Carga una copia de extension-chrome/ en Chromium (Playwright) y escribe datos de prueba en
chrome.storage. No toca la extensión ni los datos reales.
"""
import asyncio
import base64
import csv
import io
import struct
import sys
import tempfile
import zlib
from pathlib import Path

from playwright.async_api import async_playwright

from comun import Pruebas, extension_cargada


def png_rojo(w=4, h=3):
    filas = b"".join(b"\x00" + b"\xf0\x40\x40" * w for _ in range(h))

    def trozo(tipo, datos):
        return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", zlib.crc32(tipo + datos) & 0xffffffff)

    return (b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + trozo(b"IDAT", zlib.compress(filas)) + trozo(b"IEND", b""))


RECORTE = "data:image/png;base64," + base64.b64encode(png_rojo()).decode()


def prod(id, nombre, mejor, tienda, objetivo, estado, tags, vigente=True, top=None, cambio=None):
    return {"id": id, "nombre": nombre, "mejor_precio": mejor, "tienda": tienda, "precio_objetivo": objetivo,
            "en_oferta": estado in ("en_oferta", "minimo_historico"), "vigente": vigente, "tags": tags,
            "url": f"https://ejemplo.com/{id}", "top_3_tiendas": top or [],
            "estadisticas": {"estado": estado, "delta_anterior_pct": cambio,
                             "tendencia": "bajando" if cambio and cambio < 0 else None},
            "serie": [objetivo + 500, mejor] if mejor else []}


ESTADO = {"datos": {"productos": [
    prod("sony", "Audífonos Sony WH-1000XM5", 4699, "Mercado Libre", 5500, "en_oferta", ["audio"], cambio=-6.2,
         top=[{"tienda": "Mercado Libre", "precio": 4699}, {"tienda": "Tienda X", "precio": 4900}]),
    prod("kindle", "Kindle Paperwhite 16 GB", 2700, "Tienda A", 2800, "minimo_historico", ["lectura"], cambio=-10),
    prod("agotado", "Consola Agotada", None, "Mercado Libre", 8500, "sin_stock", ["gaming"]),
    prod("revisar", "Bocina Revisar", 900, "Tienda B", 1000, "revisar", ["audio"], cambio=-70),
    prod("error", "Monitor Error", 3000, "Tienda C", 2500, "error_lectura", [], vigente=False),
], "error": ""}, "series": {}, "revisadoEn": 1}

SEGUIDOS = [
    {"id": "s1", "url": "https://www.liverpool.com.mx/p", "tienda": "liverpool.com.mx", "nombre": "Consola Liverpool",
     "precio": 4000, "objetivo": 4500, "tags": ["gaming"], "historial": [{"t": 1, "p": 4800}, {"t": 2, "p": 4000}],
     "error": "", "selector": "", "precioInicial": 4800, "precioMin": 4000, "revisadoEn": 1, "imagen": "",
     "moneda": "MXN", "recorte": RECORTE},
    {"id": "s2", "url": "https://www.liverpool.com.mx/q", "tienda": "liverpool.com.mx", "nombre": "Funda Sin Oferta",
     "precio": 900, "objetivo": 500, "tags": [], "historial": [{"t": 1, "p": 900}], "error": "", "selector": "",
     "precioInicial": 900, "precioMin": 900, "revisadoEn": 1, "imagen": "", "moneda": "MXN", "recorte": ""},
]


async def main():
    P = Pruebas()
    async with async_playwright() as p:
        async with extension_cargada(p) as (ctx, sw, ext_id):
            await sw.evaluate("([e, s]) => chrome.storage.local.set({ estado: e, seguidos: s, vistos: {}, ajustes: { tema: 'oscuro', mostrarDemo: false } })",
                              [ESTADO, SEGUIDOS])
            await asyncio.sleep(1)
            insignia = await sw.evaluate("() => chrome.action.getBadgeText({})")
            # Ofertas sin leer: sony, kindle (publicados) y s1 (seguido en objetivo) = 3
            P.afirmar(insignia == "3", f"insignia cuenta 3 ofertas sin leer (dio {insignia!r})")

            pg = await ctx.new_page()
            errores = []
            pg.on("pageerror", lambda e: errores.append(str(e)))
            pg.on("console", lambda m: errores.append("console: " + m.text) if m.type == "error" else None)
            await pg.set_viewport_size({"width": 380, "height": 580})
            await pg.goto(f"chrome-extension://{ext_id}/popup.html")
            await pg.wait_for_timeout(900)

            P.afirmar(await pg.locator("#publicados .tarjeta").count() == 5, "5 publicados visibles")
            textos = await pg.locator("#publicados").inner_text()
            for etiqueta in ["Agotado", "Revisar precio", "No se pudo leer", "Otras tiendas: Tienda X"]:
                P.afirmar(etiqueta in textos, f"aparece «{etiqueta}»")
            P.afirmar(await pg.locator("#seguidos img.recorte").count() == 1, "recorte visible en el producto seguido")
            P.afirmar(await pg.locator("#seguidos .punto-nuevo").count() == 1, "punto de sin leer solo en la oferta de Liverpool")

            # Búsqueda sin acentos
            await pg.fill("#buscar-lista", "audifonos")
            await pg.wait_for_timeout(300)
            P.afirmar(await pg.locator("#publicados .tarjeta").count() == 1, "búsqueda 'audifonos' encuentra Sony sin acentos")
            await pg.fill("#buscar-lista", "zzz")
            await pg.wait_for_timeout(300)
            P.afirmar("Ningún producto coincide" in await pg.inner_text("#aviso-precios"), "mensaje cuando la búsqueda no coincide")
            await pg.fill("#buscar-lista", "")
            await pg.wait_for_timeout(300)

            # Orden por precio ascendente
            await pg.select_option("#ordenar", "precio-asc")
            await pg.wait_for_timeout(300)
            nombres = await pg.locator("#publicados .titulo").all_inner_texts()
            P.afirmar(nombres[-1] in ("Consola Agotada", "Monitor Error"), f"orden precio-asc deja sin precio al final ({nombres})")
            P.afirmar(nombres[0] == "Bocina Revisar", f"orden precio-asc: el más barato primero ({nombres[0]})")
            await pg.select_option("#ordenar", "ahorro")
            await pg.wait_for_timeout(300)

            # Marcar como leída al abrir la tarjeta
            await pg.locator("#publicados .tarjeta", has_text="Kindle").click()
            await pg.wait_for_timeout(500)
            P.afirmar(await pg.locator("#publicados .tarjeta", has_text="Kindle").locator(".punto-nuevo").count() == 0,
                      "al abrir la tarjeta se quita el punto")
            insignia = await sw.evaluate("() => chrome.action.getBadgeText({})")
            P.afirmar(insignia == "2", f"la insignia baja a 2 tras leer Kindle (dio {insignia!r})")

            # Exportar CSV
            async with pg.expect_download() as descarga:
                await pg.click("#exportar")
            d = await descarga.value
            ruta = Path(tempfile.mkdtemp(prefix="ps-csv-")) / "export.csv"
            await d.save_as(str(ruta))
            contenido = ruta.read_text(encoding="utf-8-sig")
            filas = list(csv.reader(io.StringIO(contenido)))
            P.afirmar(filas[0][:3] == ["origen", "nombre", "tienda"], "CSV con cabecera")
            P.afirmar(len(filas) == 1 + 2 + 5, f"CSV con 7 filas de datos (dio {len(filas) - 1})")
            P.afirmar(any(f[1] == "Audífonos Sony WH-1000XM5" and f[3] == "4699" for f in filas), "CSV con el precio de Sony")
            P.afirmar(any(f[5] == "error_lectura" for f in filas), "CSV con el estado error_lectura")

            P.afirmar(not errores, f"sin errores de JavaScript {errores[:3]}")
    return P.terminar()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
