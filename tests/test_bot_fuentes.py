"""Bot: escalera de extracción para URLs que tú eliges, robots.txt, palabras clave en la página y parseo.

Usa un servidor local. Los casos sin navegador no necesitan Chromium; los de selector y precio común sí
(python -m playwright install chromium).
"""
import asyncio
import json
import sys
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright

from comun import Paginas, Pruebas

import scraper as s

P = Pruebas()

PRODUCTO = {"id": "kindle", "nombre": "Kindle", "keywords_obligatorias": ["kindle"], "keywords_excluidas": [],
            "precio_minimo_filtro": 0, "precio_objetivo": 2800, "tags": []}


def pagina_html(cuerpo, titulo="Tienda", cabeza=""):
    return f"<!doctype html><html><head><title>{titulo}</title>{cabeza}</head><body>{cuerpo}</body></html>"


def json_ld(nombre, precio, moneda="MXN", disponibilidad="InStock"):
    datos = {"@type": "Product", "name": nombre,
             "offers": {"price": str(precio), "priceCurrency": moneda, "availability": f"https://schema.org/{disponibilidad}"}}
    return f'<script type="application/ld+json">{json.dumps(datos)}</script>'


async def main():
    sitio = Path(tempfile.mkdtemp(prefix="ps-fuentes-"))
    servidor = Paginas(sitio)
    try:
        # --- Parseo de precios con separadores de miles de tiendas ---
        P.afirmar(s.parse_precio("4 699") == 4699.0, "parse '4 699' (espacio de miles)")
        P.afirmar(s.parse_precio("MX$4,699") == 4699.0, "parse 'MX$4,699'")
        P.afirmar(s.parse_precio("$4,699.00") == 4699.0, "parse '$4,699.00'")
        P.afirmar(s.parse_precio("4 699,50") == 4699.5, "parse '4 699,50' (coma decimal)")
        P.afirmar(s.parse_precio("Envío gratis") is None, "texto sin número no es precio")

        # --- Etiquetas meta OpenGraph ---
        meta = s.datos_meta('<meta property="og:price:amount" content="2499.00"><meta property="og:price:currency" content="MXN">')
        P.afirmar(meta is not None and meta["precio"] == 2499.0 and meta["moneda"] == "MXN", "meta og:price:amount")
        P.afirmar(s.datos_meta("<html></html>") is None, "sin meta de precio -> None")

        # --- robots.txt: una página que el sitio no permite no se lee ---
        (sitio / "robots.txt").write_text("User-agent: *\nDisallow: /privada/\n", encoding="utf-8")
        (sitio / "privada").mkdir()
        (sitio / "privada" / "p.html").write_text(pagina_html(json_ld("Kindle", 2000)), encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Privada", "url": f"{servidor.base}/privada/p.html"}, None, PRODUCTO)
        P.afirmar(candidatos == [] and estado.startswith("bloqueado") and "robots" in estado,
                  f"robots.txt que niega la página -> bloqueado ({estado})")

        # --- JSON-LD: se toma el precio y el estado es ok ---
        (sitio / "a.html").write_text(pagina_html(json_ld("Kindle Paperwhite 16 GB", 2499)), encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Tienda A", "url": f"{servidor.base}/a.html"}, None, PRODUCTO)
        P.afirmar(candidatos and candidatos[0]["precio"] == 2499.0 and estado == "ok: JSON-LD", f"JSON-LD -> {estado}")

        # --- Título que no coincide con las palabras clave: no se toma el precio ---
        (sitio / "otro.html").write_text(pagina_html(json_ld("Libro de cocina", 150)), encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Tienda O", "url": f"{servidor.base}/otro.html"}, None, PRODUCTO)
        P.afirmar(candidatos == [] and estado.startswith("sin coincidencia"), f"título ajeno al producto -> sin coincidencia ({estado})")

        # --- Moneda distinta de MXN ---
        (sitio / "usd.html").write_text(pagina_html(json_ld("Kindle", 199, moneda="USD")), encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Tienda U", "url": f"{servidor.base}/usd.html"}, None, PRODUCTO)
        P.afirmar(candidatos == [] and estado.startswith("moneda no soportada"), f"USD -> moneda no soportada ({estado})")

        # --- Solo meta OpenGraph (sin JSON-LD) ---
        (sitio / "meta.html").write_text(pagina_html(
            '<p>Kindle</p>', cabeza='<meta property="og:price:amount" content="2300"><meta property="og:price:currency" content="MXN">'),
            encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Tienda M", "url": f"{servidor.base}/meta.html"}, None, PRODUCTO)
        P.afirmar(candidatos and candidatos[0]["precio"] == 2300.0 and estado == "ok: meta OpenGraph", f"meta OpenGraph -> {estado}")

        # --- Sin navegador y sin JSON-LD ni meta: no hay forma de leer el precio ---
        (sitio / "sin.html").write_text(pagina_html('<span class="price">$1,299.00</span>'), encoding="utf-8")
        candidatos, estado = await s.leer_url({"tienda": "Tienda S", "url": f"{servidor.base}/sin.html"}, None, PRODUCTO)
        P.afirmar(candidatos == [] and estado.startswith("sin navegador"), f"sin navegador ni datos estructurados ({estado})")

        # --- Con navegador: precio común y precio tachado ---
        (sitio / "comun.html").write_text(pagina_html(
            '<div class="product-price"><s>$2,000.00</s> <span class="current">$1,500.00</span></div>'), encoding="utf-8")
        (sitio / "captcha.html").write_text(pagina_html("<p>Verifica que eres humano</p>", titulo="Captcha"), encoding="utf-8")
        async with async_playwright() as p:
            navegador = await p.chromium.launch(headless=True)
            try:
                pagina = await navegador.new_page()
                candidatos, estado = await s.leer_url({"tienda": "Tienda C", "url": f"{servidor.base}/comun.html"}, pagina, PRODUCTO)
                P.afirmar(candidatos and candidatos[0]["precio"] == 1500.0 and estado.startswith("ok: precio detectado"),
                          f"precio común ignora el tachado ({estado})")

                candidatos, estado = await s.leer_url({"tienda": "Tienda Cap", "url": f"{servidor.base}/captcha.html",
                                                       "selector_css": ".precio"}, pagina, PRODUCTO)
                P.afirmar(candidatos == [] and estado.startswith("bloqueado") and "CAPTCHA" in estado, f"captcha -> bloqueado ({estado})")
            finally:
                await navegador.close()

        # --- Configuración: selector_css es opcional, pero si existe debe ser texto ---
        ruta = sitio / "productos.json"
        s.ARCHIVO_PRODUCTOS = ruta
        base = {"id": "k", "nombre": "K", "keywords_obligatorias": ["k"], "precio_minimo_filtro": 0, "precio_objetivo": 10}
        ruta.write_text(json.dumps([{**base, "urls_personalizadas": [{"tienda": "T", "url": "https://t.mx/p"}]}]), encoding="utf-8")
        try:
            s.cargar_productos()
            P.afirmar(True, "URL sin selector_css se acepta")
        except SystemExit:
            P.afirmar(False, "URL sin selector_css se acepta")
        ruta.write_text(json.dumps([{**base, "urls_personalizadas": [{"tienda": "T", "url": "https://t.mx/p", "selector_css": "  "}]}]), encoding="utf-8")
        try:
            s.cargar_productos()
            P.afirmar(False, "selector_css vacío se rechaza")
        except SystemExit:
            P.afirmar(True, "selector_css vacío se rechaza")
    finally:
        servidor.cerrar()
    return P.terminar()


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
