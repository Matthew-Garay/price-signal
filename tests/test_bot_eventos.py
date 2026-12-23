"""Bot: qué avisos se envían en una secuencia de revisiones.

Comprueba que no se repiten avisos cuando nada cambia, que una bajada de 1.8 % con cambio
de imagen envía un solo aviso agrupado, y que un agotado envía un aviso de disponibilidad.
Necesita Chromium de Playwright instalado (python -m playwright install chromium).
"""
import sys
import tempfile
from pathlib import Path

from comun import EntornoBot, Paginas, Pruebas, pagina_producto

P = Pruebas()
sitio = Path(tempfile.mkdtemp(prefix="ps-eventos-"))
servidor = Paginas(sitio)


def pagina(precio, imagen, disponibilidad="InStock"):
    (sitio / "a.html").write_text(pagina_producto(precio, disponibilidad, imagen), encoding="utf-8")


try:
    productos = [{
        "id": "kindle", "nombre": "Kindle Paperwhite 16 GB", "keywords_obligatorias": ["kindle"],
        "keywords_excluidas": [], "precio_minimo_filtro": 0, "precio_objetivo": 2800, "tags": [],
        "alertas": ["objetivo", "minimo", "bajada", "disponibilidad", "imagen"],
        "urls_personalizadas": [{"tienda": "Tienda A", "url": f"{servidor.base}/a.html", "selector_css": "#precio"}]}]
    bot = EntornoBot(productos)

    pagina(3500, "https://img.mx/v1.jpg")
    bot.revisar()

    # Baja a 2700: cruza el objetivo (2800) y es bajada. Debe haber un aviso.
    pagina(2700, "https://img.mx/v1.jpg")
    avisos = bot.revisar()["avisos"]
    P.afirmar(len(avisos) == 1, f"2: baja a 2700 envía un aviso ({len(avisos)})")
    P.afirmar(bool(avisos) and "alcanzó tu precio objetivo" in avisos[0] and "bajó de precio" in avisos[0],
              "2: el aviso menciona objetivo y bajada")

    # Sin cambios: ningún aviso de precio.
    pagina(2700, "https://img.mx/v1.jpg")
    P.afirmar(bot.revisar()["avisos"] == [], "3: sin cambios no se repiten avisos")

    # Baja de 1.8 % y cambia la imagen: un solo aviso agrupado (la histéresis evita avisos por cada cambio).
    pagina(2650, "https://img.mx/v2.jpg")
    avisos = bot.revisar()["avisos"]
    P.afirmar(len(avisos) == 1, f"4: baja de 1.8 % con cambio de imagen envía un solo aviso ({len(avisos)})")

    # Se agota: un aviso de disponibilidad.
    pagina(2650, "https://img.mx/v2.jpg", "OutOfStock")
    avisos = bot.revisar()["avisos"]
    P.afirmar(len(avisos) == 1, f"5: agotarse envía un aviso ({len(avisos)})")
    P.afirmar(bool(avisos) and "Sin stock por ahora." in avisos[0], "5: el aviso dice que está agotado")

    # Sigue agotado: no se repite.
    pagina(2650, "https://img.mx/v2.jpg", "OutOfStock")
    P.afirmar(bot.revisar()["avisos"] == [], "6: sigue agotado y no se repite el aviso")
finally:
    servidor.cerrar()

sys.exit(P.terminar())
