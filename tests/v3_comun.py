"""Ayudas compartidas por las pruebas de la extensión v3 (extension-chrome/).

Genera un certificado TLS temporal con openssl (debe estar en el PATH) y una copia de la extensión
en una carpeta temporal. Ninguna prueba escribe en el repo.
"""
import atexit
import json
import shutil
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

RAIZ = Path(__file__).resolve().parents[1]
EXTENSION = RAIZ / "extension-chrome"
SCRATCH = Path(tempfile.mkdtemp(prefix="ps-v3-"))
atexit.register(shutil.rmtree, SCRATCH, ignore_errors=True)
EXT = None   # carpeta temporal con la copia de la extensión (la fija preparar_extension)
CERT = None
KEY = None

ESTADO = {"precio": "4699.00", "visible": "$4,699.00"}
ROBOTS = "User-agent: *\nDisallow: /privado\n"
PETICIONES = []   # (ruta, "visita" | "simple"): visita es una página abierta en el navegador; simple, un fetch
resultados = []


def verificar(nombre, cumple, detalle=""):
    resultados.append(bool(cumple))
    print(("PASS " if cumple else "FAIL ") + nombre + (f"  [{detalle}]" if detalle and not cumple else ""))


def pagina_producto(precio_num, visible, nombre="Audifonos Demo XM5", puerto=0):
    return f"""<!doctype html><html lang="es"><head><meta charset="utf-8"><title>{nombre}</title>
<script type="application/ld+json">{{"@context":"https://schema.org","@type":"Product","name":"{nombre}",
"image":"https://prueba.local:{puerto}/img.jpg","offers":{{"@type":"Offer","price":"{precio_num}",
"priceCurrency":"MXN","availability":"https://schema.org/InStock"}}}}</script></head>
<body><h1>{nombre}</h1><div class="precio">{visible}</div></body></html>""".encode("utf-8")


PICKER = b"""<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Picker</title></head><body>
<div class="card"><p class="nombre">Audifonos XM5</p><span class="precio-final">$1,299.00</span> <s>$1,899.00</s></div>
<div id="sh"></div>
<script>const r = document.getElementById('sh').attachShadow({mode:'open'}); r.innerHTML = '<span class="sp">$777.00</span>';</script>
</body></html>"""


def hoja(cuerpo, cabeza=""):
    return ('<!doctype html><html lang="es-MX"><head><meta charset="utf-8"><title>Tenis Street</title>' + cabeza
            + "</head><body><h1>Tenis Street</h1>" + cuerpo + "</body></html>").encode("utf-8")


VIGENTE = '<div class="ficha"><span class="precio importe">$1,299.00</span></div>'
# Tiendas que tratan distinto a una petición simple y a una visita, o que no caben en el caso fácil.
DIFICILES = {
    "/cortada": hoja(VIGENTE),
    "/negada": hoja(VIGENTE),
    "/vetada": hoja('<p>Acceso denegado</p><p class="precio">$199.00</p>'),
    "/retirada": hoja('<p>Este producto ya no existe</p><h2>Te puede interesar</h2><p class="precio">$199.00</p>'),
    "/tardia": hoja('<div class="ficha"><span class="precio"></span></div><script>setTimeout(function(){'
                    'document.querySelector(".precio").textContent="$1,299.00";},5000);</script>'),
    "/pesada": hoja('<script>window.datos="' + "x" * 2_600_000 + '";</script><p class="precio">$1,299.00</p>'),
    "/oferta": hoja('<s>$1,899.00</s> <span class="importe">$1,299.00</span>',
                    '<script type="application/ld+json">{"@type":"Product","name":"Tenis Street","offers":'
                    '{"@type":"Offer","price":"1899.00","priceCurrency":"MXN"}}</script>'),
}


class Servidor(BaseHTTPRequestHandler):
    puerto = 0

    def do_GET(self):
        ruta = self.path.split("?")[0]
        tipo, codigo = "text/html; charset=utf-8", 200
        visita = self.headers.get("Sec-Fetch-Dest") == "document"
        PETICIONES.append((ruta, "visita" if visita else "simple"))
        if ruta == "/cortada" and not visita:
            self.close_connection = True   # corta sin responder
            return
        if ruta == "/muro":
            # Redirección a un muro de verificación, como hace Mercado Libre con clientes sin sesión.
            self.send_response(302)
            self.send_header("Location", "/captcha/wall?go_url=%2Fmuro")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if ruta == "/captcha/wall":
            cuerpo = b"<!doctype html><html><head><title>Seguridad</title></head><body><p>Verifica que eres humano</p></body></html>"
        elif ruta == "/robots.txt":
            cuerpo, tipo = ROBOTS.encode(), "text/plain"
        elif ruta == "/producto":
            cuerpo = pagina_producto(ESTADO["precio"], ESTADO["visible"], puerto=self.puerto)
        elif ruta == "/otra":
            cuerpo = pagina_producto("3500.00", "$3,500.00", puerto=self.puerto)
        elif ruta == "/js":
            cuerpo = (b'<!doctype html><html><head><title>JS</title></head><body>'
                      b'<div class="precio-final" id="p"></div>'
                      b'<script>setTimeout(function(){document.getElementById("p").textContent="$2,499.00"},300);</script>'
                      b'</body></html>')
        elif ruta == "/captcha":
            cuerpo = b"<!doctype html><html><head><title>Just a moment...</title></head><body>cf-challenge</body></html>"
        elif ruta.startswith("/privado"):
            cuerpo = pagina_producto("1000.00", "$1,000.00", "Privado", puerto=self.puerto)
        elif ruta == "/sinprecio":
            cuerpo = b"<!doctype html><html><head><title>Tienda</title></head><body><p>Sin precio</p></body></html>"
        elif ruta == "/picker":
            cuerpo = PICKER
        elif ruta == "/tachado-css":
            # El precio tachado (más bajo) se tacha por hoja de estilos, no por <s> ni style="".
            cuerpo = (b"<!doctype html><html><head><title>Tienda</title><style>.viejo{text-decoration:line-through}"
                      b"</style></head><body><span class=\"precio-viejo viejo\">$800.00</span> "
                      b"<span class=\"precio-actual\">$1,000.00</span></body></html>")
        elif ruta == "/css":
            # Sin datos estructurados: el precio solo se puede elegir con el selector visual.
            cuerpo = (b"<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Tienda</title></head>"
                      b"<body><h1>Audifonos XM5</h1><div class=\"ficha\"><span class=\"importe\">$1,299.00</span></div>"
                      b"</body></html>")
        elif ruta == "/css-js":
            # Igual, pero el precio lo pinta JavaScript un segundo después de cargar.
            cuerpo = (b"<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Tienda</title></head>"
                      b"<body><h1>Audifonos XM5</h1><div class=\"ficha\"><span class=\"importe\"></span></div>"
                      b"<script>setTimeout(function(){document.querySelector('.importe').textContent='$1,299.00';},1000);"
                      b"</script></body></html>")
        elif ruta == "/img.jpg":
            cuerpo, tipo = imagen_png(96, 96), "image/png"
        elif ruta in DIFICILES:
            cuerpo = DIFICILES[ruta]
            codigo = {"/retirada": 404, "/vetada": 403, "/negada": 200 if visita else 403}.get(ruta, 200)
        else:
            cuerpo, codigo = b"no", 404
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def log_message(self, *args):
        pass


def generar_certificado():
    """Certificado autofirmado para prueba.local, creado una vez por ejecución."""
    global CERT, KEY
    CERT, KEY = SCRATCH / "cert.pem", SCRATCH / "key.pem"
    if CERT.exists() and KEY.exists():
        return
    try:
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(KEY), "-out", str(CERT),
             "-days", "2", "-subj", "/CN=prueba.local", "-addext", "subjectAltName=DNS:prueba.local"],
            check=True, capture_output=True,
        )
    except FileNotFoundError:
        raise RuntimeError("Estas pruebas necesitan openssl en el PATH (viene con Git for Windows).")


def preparar_extension():
    global EXT
    generar_certificado()
    EXT = SCRATCH / "ext"
    if EXT.exists():
        shutil.rmtree(EXT)
    shutil.copytree(EXTENSION, EXT)
    manifest_path = EXT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["host_permissions"] = ["https://prueba.local/*"]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (EXT / "probador.html").write_text('<!doctype html><script src="probador.js"></script>', encoding="utf-8")
    (EXT / "probador.js").write_text("window.enviar = (m) => chrome.runtime.sendMessage(m);", encoding="utf-8")


def imagen_png(ancho, alto):
    """PNG sin dependencias: degradado azul-violeta para la miniatura de los productos de prueba."""
    crudo = bytearray()
    for y in range(alto):
        crudo.append(0)
        for x in range(ancho):
            crudo += bytes((40 + x * 160 // ancho, 60 + y * 120 // alto, 200))

    def trozo(tipo, datos):
        return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", zlib.crc32(tipo + datos) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", ancho, alto, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + trozo(b"IHDR", ihdr) + trozo(b"IDAT", zlib.compress(bytes(crudo))) + trozo(b"IEND", b"")


def pestana_id(probador, url):
    """Id de la pestaña abierta en `url`. La extensión no tiene el permiso 'tabs', así que se lee location.href
    en cada pestaña a la que sí puede inyectar código."""
    return probador.evaluate("""async (url) => {
        for (const pestana of await chrome.tabs.query({})) {
            try {
                const [resultado] = await chrome.scripting.executeScript({ target: { tabId: pestana.id }, func: () => location.href });
                if (resultado && resultado.result === url) return pestana.id;
            } catch (error) {
                // Pestañas que la extensión no puede leer (por ejemplo, otras páginas de la extensión).
            }
        }
        return null;
    }""", url)


def inyectar_selector(probador, tab_id):
    """Inyecta el selector visual igual que el botón Capturar del popup (interfaz/punto-y-clic.js)."""
    probador.evaluate("""async (id) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['interfaz/punto-y-clic.js'] });
    }""", tab_id)


def clic_en(pagina, elemento_js):
    """Clic real del ratón en el centro de un elemento (puede estar dentro de un shadow root)."""
    xy = pagina.evaluate(f"() => {{ const r = ({elemento_js}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }}")
    pagina.mouse.move(xy[0], xy[1])
    pagina.mouse.click(xy[0], xy[1])


def capturas_de(probador):
    """Capturas pendientes (claves captura:<id de pestaña>) en la sesión de la extensión: las que deja «Guardar después»."""
    sesion = probador.evaluate("() => chrome.storage.session.get(null)")
    return {clave: valor for clave, valor in sesion.items() if clave.startswith("captura:")}


def tienda_guardada(probador, url, esperar_s=6):
    """Producto y anclajes de la tienda guardada con esa dirección, o None. El selector visual guarda al confirmar en
    la página (Esc y luego Enter), así que los anclajes se leen de la tienda. Espera hasta esperar_s segundos."""
    fin = time.time() + esperar_s
    while True:
        for producto in probador.evaluate("(m) => window.enviar(m)", {"tipo": "listar"})["productos"]:
            for tienda in producto["tiendas"]:
                if tienda["url"] == url:
                    return {"producto": producto["id"], "anclajes": tienda.get("anclajes") or []}
        if time.time() >= fin:
            return None
        time.sleep(0.3)


def iniciar_servidor(puerto=0):
    servidor = ThreadingHTTPServer(("127.0.0.1", puerto), Servidor)
    contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    contexto.load_cert_chain(CERT, KEY)
    servidor.socket = contexto.wrap_socket(servidor.socket, server_side=True)
    Servidor.puerto = servidor.server_address[1]
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    return servidor, servidor.server_address[1]
