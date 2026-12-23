"""Bot de punta a punta: seis revisiones seguidas de un producto con tres tiendas en un servidor local.

Cubre: la tienda más barata gana, una caída sospechosa queda en «revisar» hasta que la
siguiente lectura la confirma, una tienda que deja de responder cuenta como error y no
como agotado, y el agotado sólo se afirma cuando todas las tiendas responden.
Necesita Chromium de Playwright instalado (python -m playwright install chromium).
"""
import sys
import tempfile
from pathlib import Path

from comun import EntornoBot, Paginas, Pruebas, pagina_producto

P = Pruebas()
sitio = Path(tempfile.mkdtemp(prefix="ps-sitio-"))
servidor = Paginas(sitio)


def pagina(nombre, precio, disponibilidad="InStock"):
    (sitio / nombre).write_text(pagina_producto(precio, disponibilidad), encoding="utf-8")


try:
    productos = [{
        "id": "kindle", "nombre": "Kindle Paperwhite 16 GB", "keywords_obligatorias": ["kindle"],
        "keywords_excluidas": [], "precio_minimo_filtro": 0, "precio_objetivo": 2800, "tags": ["lectura"],
        "urls_personalizadas": [
            {"tienda": "Tienda A", "url": f"{servidor.base}/a.html", "selector_css": "#precio"},
            {"tienda": "Tienda B", "url": f"{servidor.base}/b.html", "selector_css": "#precio"},
            {"tienda": "Tienda C", "url": f"{servidor.base}/c.html", "selector_css": "#precio"},
        ]}]
    bot = EntornoBot(productos)

    # 1. Tienda A en 3500, B agotada, C no existe (404).
    pagina("a.html", 3500)
    pagina("b.html", 2500, "OutOfStock")
    r = bot.revisar()["productos"][0]
    P.afirmar(r["mejor_precio"] == 3500 and r["tienda"] == "Tienda A", "1: gana la tienda disponible más barata (3500 en A)")
    P.afirmar(not r["fuentes"]["Tienda C"].startswith("ok"), f"1: C no existe y se registra como fallo ({r['fuentes']['Tienda C']})")
    P.afirmar(r["vigente"] is True and r["error"] is False, "1: con un precio válido el producto sigue vigente aunque una tienda falle")
    P.afirmar(r["sin_stock"] is False, "1: con una tienda fallida no se afirma que esté agotado")

    # 2. Baja normal a 3400: nuevo mínimo histórico.
    pagina("a.html", 3400)
    r = bot.revisar()["productos"][0]
    P.afirmar(r["mejor_precio"] == 3400, "2: precio actualizado a 3400")
    P.afirmar(r["estadisticas"]["estado"] == "minimo_historico", "2: 3400 es el nuevo mínimo histórico")

    # 3. Caída de 70 % en una sola lectura: queda en revisión, no se avisa como oferta.
    pagina("a.html", 1000)
    r = bot.revisar()["productos"][0]
    P.afirmar(r["estadisticas"]["estado"] == "revisar", "3: caída de 70 % queda en «revisar»")
    P.afirmar(r["en_oferta"] is False, "3: la caída sospechosa no se marca como oferta")

    # 4. La siguiente lectura queda cerca (1050): se confirma y deja de estar en revisión.
    pagina("a.html", 1050)
    r = bot.revisar()["productos"][0]
    P.afirmar(r["estadisticas"]["estado"] != "revisar", "4: la siguiente lectura confirma el precio")
    P.afirmar(r["mejor_precio"] == 1050, "4: el precio confirmado es 1050")

    # 5. Tienda A deja de responder: error con el último precio como dato anterior.
    (sitio / "a.html").unlink()
    r = bot.revisar()["productos"][0]
    P.afirmar(r["estadisticas"]["estado"] == "error_lectura", "5: Tienda A sin respuesta -> error_lectura")
    P.afirmar(r["vigente"] is False and r["mejor_precio"] == 1050, "5: se conserva el último precio como dato anterior")

    # 6. Todas las tiendas responden y están agotadas: ahora sí es agotado.
    pagina("a.html", 2600, "OutOfStock")
    pagina("b.html", 2500, "OutOfStock")
    pagina("c.html", 2400, "OutOfStock")
    r = bot.revisar()["productos"][0]
    P.afirmar(r["sin_stock"] is True and r["mejor_precio"] is None, "6: todas agotadas -> sin_stock")
    P.afirmar(r["estadisticas"]["estado"] == "sin_stock", "6: estado sin_stock")

    registros = bot.historial("kindle")["registros"]
    P.afirmar(len(registros) == 6, f"el historial tiene una entrada por revisión ({len(registros)})")
finally:
    servidor.cerrar()

sys.exit(P.terminar())
