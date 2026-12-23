"""Ayudas compartidas por las pruebas de Price Signal.

Solo usa lo que ya está en requirements.txt (playwright). Todo lo que se escribe
va a carpetas temporales: las pruebas no modifican productos.json, precios.json,
historial.json ni extension-chrome/.
"""
import asyncio
import contextlib
import functools
import http.server
import io
import json
import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
EXTENSION = RAIZ / "extension-chrome"
FIXTURES = Path(__file__).resolve().parent / "fixtures"

if str(RAIZ) not in sys.path:
    sys.path.insert(0, str(RAIZ))


class Pruebas:
    """Registra cada comprobación y muestra PASS / FAIL, igual que en las pruebas originales."""

    def __init__(self):
        self.total = 0
        self.fallos = []

    def afirmar(self, cumple, nombre):
        self.total += 1
        print(("PASS " if cumple else "FAIL ") + nombre)
        if not cumple:
            self.fallos.append(nombre)

    def terminar(self):
        if self.fallos:
            print(f"FALLARON {len(self.fallos)} de {self.total}: {self.fallos}")
            return 1
        print(f"TODAS OK ({self.total} comprobaciones)")
        return 0


def pagina_producto(precio, disponibilidad="InStock", imagen=None, nombre="Kindle Paperwhite 16 GB"):
    """HTML con datos schema.org Product (JSON-LD), como los que lee el bot en tiendas reales."""
    producto = {"@type": "Product", "name": nombre,
                "offers": {"price": str(precio), "priceCurrency": "MXN",
                           "availability": f"https://schema.org/{disponibilidad}"}}
    if imagen:
        producto["image"] = [imagen]
    return ('<!doctype html><html><head><title>Tienda</title><script type="application/ld+json">'
            + json.dumps(producto) + '</script></head><body>Kindle</body></html>')


class Paginas:
    """Sirve una carpeta por HTTP en un puerto libre de 127.0.0.1."""

    def __init__(self, carpeta: Path):
        class Silencioso(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *args):
                pass

        manejador = functools.partial(Silencioso, directory=str(carpeta))
        self.servidor = http.server.ThreadingHTTPServer(("127.0.0.1", 0), manejador)
        self.base = f"http://127.0.0.1:{self.servidor.server_address[1]}"
        threading.Thread(target=self.servidor.serve_forever, daemon=True).start()

    def cerrar(self):
        self.servidor.shutdown()
        self.servidor.server_close()


class EntornoBot:
    """Ejecuta scraper.main() en proceso sobre archivos temporales.

    Mercado Libre se reemplaza por una respuesta «bloqueada» para que el resultado no
    dependa de la red. Los avisos de Telegram se guardan en una lista en vez de enviarse.
    """

    def __init__(self, productos: list[dict]):
        import scraper

        self.s = scraper
        # Las páginas de prueba son estáticas: no hace falta esperar los 15 s de producción por cada tienda caída.
        scraper.TIMEOUT_SELECTOR_MS = 2_000
        self.carpeta = Path(tempfile.mkdtemp(prefix="ps-bot-"))
        scraper.ARCHIVO_PRODUCTOS = self.carpeta / "productos.json"
        scraper.ARCHIVO_PRECIOS = self.carpeta / "precios.json"
        scraper.ARCHIVO_HISTORIAL = self.carpeta / "historial.json"
        scraper.ARCHIVO_PRODUCTOS.write_text(json.dumps(productos, ensure_ascii=False), encoding="utf-8")
        scraper.token_mercadolibre = lambda: None
        scraper.buscar_mercadolibre = lambda producto, token: ([], "bloqueado: prueba sin Mercado Libre")
        scraper.enviar_webhook = lambda carga: False
        self.telegram = []
        scraper.enviar_telegram = self._guardar_telegram
        for variable in ("WEBHOOK_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"):
            os.environ.pop(variable, None)

    def _guardar_telegram(self, texto):
        self.telegram.append(texto)
        return True

    def revisar(self) -> dict:
        """Una revisión completa. Devuelve los productos de precios.json y los avisos enviados."""
        self.telegram.clear()
        with contextlib.redirect_stdout(io.StringIO()):
            asyncio.run(self.s.main())
        precios = json.loads(self.s.ARCHIVO_PRECIOS.read_text(encoding="utf-8"))
        return {"productos": precios["productos"], "avisos": list(self.telegram)}

    def historial(self, producto_id: str) -> dict:
        datos = json.loads(self.s.ARCHIVO_HISTORIAL.read_text(encoding="utf-8"))
        return datos["productos"][producto_id]


def copiar_extension(destino: Path, hosts_extra=()) -> Path:
    """Copia extension-chrome/. Si hace falta, añade permisos de host solo en la copia."""
    shutil.copytree(EXTENSION, destino, dirs_exist_ok=True)
    if hosts_extra:
        ruta = destino / "manifest.json"
        manifest = json.loads(ruta.read_text(encoding="utf-8"))
        manifest["host_permissions"] = manifest.get("host_permissions", []) + list(hosts_extra)
        ruta.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return destino


@contextlib.asynccontextmanager
async def extension_cargada(p, hosts_extra=()):
    """Abre Chromium con una copia de la extensión. Entrega (contexto, service worker, id de la extensión)."""
    carpeta = Path(tempfile.mkdtemp(prefix="ps-ext-"))
    perfil = Path(tempfile.mkdtemp(prefix="ps-perfil-"))
    ext = copiar_extension(carpeta / "extension", hosts_extra)
    ctx = await p.chromium.launch_persistent_context(
        str(perfil), channel="chromium", headless=True, accept_downloads=True,
        args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"])
    try:
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
        await asyncio.sleep(1.5)  # deja terminar el arranque del service worker
        yield ctx, sw, sw.url.split("/")[2]
    finally:
        await ctx.close()
        shutil.rmtree(carpeta, ignore_errors=True)
        shutil.rmtree(perfil, ignore_errors=True)
