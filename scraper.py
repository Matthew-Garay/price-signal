"""Price Signal: vigila precios y guarda su historial.

Fuentes por producto:
- Mercado Libre México, con la API pública de búsqueda (filtrada por keywords y precio mínimo).
- URLs exactas que tú elijas (urls_personalizadas): primero se intenta el JSON-LD (offers.price);
  si no existe, se abre la página con Playwright y se lee el selector CSS ignorando precios tachados.

Amazon no se consulta: sus términos de uso no permiten el raspado automático.

Salidas:
- precios.json: foto actual de cada producto, con estadísticas (lo que muestra la extensión).
- historial.json: un registro por revisión y producto, con la serie completa de precios.
- Avisos (opcionales, solo se envían si hay secretos configurados): Telegram (TELEGRAM_BOT_TOKEN y
  TELEGRAM_CHAT_ID) y un webhook JSON (WEBHOOK_URL, https). Avisan cuando un producto entra en oferta o
  marca un mínimo histórico, y solo una vez por bajada.

Estados: minimo_historico, en_oferta, bajo, subio, igual, sin_stock, error_lectura, revisar (caída
sospechosa, pendiente de confirmar en la siguiente revisión) y sin_precio.

Las fallas de red, bloqueos o CAPTCHA no detienen el script: se registran por fuente. Solo un
productos.json inválido termina con error.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import TimeoutError as PlaywrightTimeout
from playwright.async_api import async_playwright

RAIZ = Path(__file__).resolve().parent
ARCHIVO_PRODUCTOS = RAIZ / "productos.json"
ARCHIVO_PRECIOS = RAIZ / "precios.json"
ARCHIVO_HISTORIAL = RAIZ / "historial.json"

ML_BUSQUEDA = "https://api.mercadolibre.com/sites/MLM/search"
ML_TOKEN = "https://api.mercadolibre.com/oauth/token"
TELEGRAM = "https://api.telegram.org/bot{token}/sendMessage"
USER_AGENT = "Mozilla/5.0 (compatible; PriceSignal/2.5)"
UMBRAL_CAIDA_ANOMALA = 0.5   # una lectura por debajo de la mitad de la anterior se marca para revisar
TOLERANCIA_CONFIRMACION = 0.1  # si la siguiente lectura queda a ±10 % de la sospechosa, se confirma

TIMEOUT_HTTP_S = 20
TIMEOUT_PAGINA_MS = 30_000
TIMEOUT_SELECTOR_MS = 15_000
MAX_RESULTADOS = 50
MAX_REGISTROS = 400        # registros de historial por producto
SERIE_SPARKLINE = 30       # puntos que se envían a la extensión para la mini gráfica
ESTADOS_OFERTA = ("en_oferta", "minimo_historico")
# Reglas de aviso. Cada producto puede definir "alertas" en productos.json; si no, se usan estas.
#   objetivo: el precio llega al objetivo · minimo: mínimo histórico · bajada: bajó frente a la revisión anterior
#   disponibilidad: pasa a agotado o vuelve a tener stock · imagen: cambió la imagen principal de la página
ALERTAS_VALIDAS = ("objetivo", "minimo", "bajada", "disponibilidad", "imagen")
ALERTAS_POR_DEFECTO = ["objetivo", "minimo"]
EVENTOS_DE_PRECIO = ("objetivo", "minimo", "bajada")
HISTERESIS_AVISO = 0.99  # un precio solo vuelve a avisar si baja al menos 1 % frente al último aviso
TEXTO_EVENTO = {
    "objetivo": "alcanzó tu precio objetivo",
    "minimo": "llegó a su mínimo histórico",
    "bajada": "bajó de precio",
    "disponibilidad": "cambió su disponibilidad",
    "imagen": "cambió la imagen del producto",
}

# Títulos que no son producto nuevo. Se descartan salvo que las keywords los pidan.
NO_NUEVO = ("reacondicionado", "reacondicionada", "renewed", "refurbished", "usado", "usada",
            "seminuevo", "seminueva", "open box")

# Dentro de la página: texto visible del elemento, sin lo tachado (del, s, strike, line-through).
JS_TEXTO_VIGENTE = """
(el) => {
  const tachado = (nodo) => {
    for (let x = nodo; x && x !== el.parentElement; x = x.parentElement) {
      if (x.matches && x.matches('del, s, strike')) return true;
      if (getComputedStyle(x).textDecorationLine.includes('line-through')) return true;
    }
    return false;
  };
  const partes = [];
  const recorrer = (nodo) => {
    for (const hijo of nodo.childNodes) {
      if (hijo.nodeType === 3) {
        if (!tachado(hijo.parentElement)) partes.push(hijo.textContent);
      } else if (hijo.nodeType === 1) {
        if (hijo.matches('del, s, strike')) continue;
        recorrer(hijo);
      }
    }
  };
  recorrer(el);
  return partes.join(' ');
}
"""


# ---------- Utilidades ----------

def ahora_utc() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(momento: datetime) -> str:
    return momento.isoformat().replace("+00:00", "Z")


def hora_mexico(momento: datetime) -> datetime:
    """Hora del centro de México. Desde 2022 no hay horario de verano: siempre CST (UTC-6)."""
    try:
        from zoneinfo import ZoneInfo
        return momento.astimezone(ZoneInfo("America/Mexico_City"))
    except Exception:  # sin base de datos de zonas horarias
        return momento.astimezone(timezone(timedelta(hours=-6), "CST"))


def normalizar(texto: str) -> str:
    """Minúsculas y sin acentos: "Audífonos" -> "audifonos"."""
    descompuesto = unicodedata.normalize("NFD", str(texto or ""))
    return "".join(c for c in descompuesto if unicodedata.category(c) != "Mn").lower()


def compactar(texto: str) -> str:
    """Solo letras y números: "WH-1000XM5" -> "wh1000xm5"."""
    return re.sub(r"[^a-z0-9]", "", normalizar(texto))


def contiene_palabra(texto: str, palabra: str) -> bool:
    return re.search(rf"\b{re.escape(normalizar(palabra))}\b", texto) is not None


def parse_precio(valor) -> float | None:
    """Convierte "$1,299.50", "1.299,50", "4699" o 4699 en número. Si el último separador va
    seguido de 1 o 2 cifras, es decimal; si va seguido de 3, son miles."""
    if isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        return float(valor) if valor > 0 else None
    encontrado = re.search(r"\d(?:[\d.,]*\d)?", str(valor or ""))
    if not encontrado:
        return None
    s = encontrado.group(0)
    punto, coma = s.rfind("."), s.rfind(",")
    if punto > -1 and coma > -1:
        s = s.replace(",", "") if punto > coma else s.replace(".", "").replace(",", ".")
    elif punto > -1 or coma > -1:
        separador = "." if punto > -1 else ","
        partes = s.split(separador)
        miles = len(partes) > 2 or len(partes[-1]) == 3
        s = "".join(partes) if miles else ".".join(partes)
    try:
        numero = float(s)
    except ValueError:
        return None
    return numero if numero > 0 else None


def primera_linea(error: Exception) -> str:
    return (str(error).strip().splitlines() or [type(error).__name__])[0][:200]


# ---------- Archivos ----------

def _lista_de_textos(valor, campo: str, producto_id: str) -> list[str]:
    if valor is None:
        return []
    if not isinstance(valor, list) or not all(isinstance(x, str) and x.strip() for x in valor):
        sys.exit(f"Producto {producto_id}: '{campo}' debe ser una lista de textos.")
    return [x.strip() for x in valor]


def cargar_productos() -> list[dict]:
    """Lee y valida productos.json. Un archivo inválido sí detiene el script."""
    try:
        productos = json.loads(ARCHIVO_PRODUCTOS.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        sys.exit(f"No se pudo leer {ARCHIVO_PRODUCTOS.name}: {error}")

    if not isinstance(productos, list) or not productos:
        sys.exit(f"{ARCHIVO_PRODUCTOS.name} debe ser una lista con al menos un producto.")

    vistos = set()
    for i, p in enumerate(productos, start=1):
        if not isinstance(p, dict):
            sys.exit(f"Producto {i}: debe ser un objeto.")
        faltan = [c for c in ("id", "nombre", "keywords_obligatorias", "precio_minimo_filtro", "precio_objetivo") if c not in p]
        if faltan:
            sys.exit(f"Producto {i}: faltan los campos {', '.join(faltan)}.")
        if not isinstance(p["id"], str) or not p["id"].strip() or p["id"] in vistos:
            sys.exit(f"Producto {i}: 'id' debe ser un texto único.")
        vistos.add(p["id"])
        if not isinstance(p["nombre"], str) or not p["nombre"].strip():
            sys.exit(f"Producto {p['id']}: 'nombre' no puede estar vacío.")
        palabras = p["keywords_obligatorias"]
        if not isinstance(palabras, list) or not palabras or not all(isinstance(k, str) and k.strip() for k in palabras):
            sys.exit(f"Producto {p['id']}: 'keywords_obligatorias' debe ser una lista de textos no vacía.")
        for campo in ("precio_minimo_filtro", "precio_objetivo"):
            valor = p[campo]
            if isinstance(valor, bool) or not isinstance(valor, (int, float)) or valor < 0:
                sys.exit(f"Producto {p['id']}: '{campo}' debe ser un número mayor o igual a 0.")

        p["keywords_excluidas"] = _lista_de_textos(p.get("keywords_excluidas"), "keywords_excluidas", p["id"])
        p["tags"] = [t.lower().lstrip("#") for t in _lista_de_textos(p.get("tags"), "tags", p["id"])]

        urls = p.get("urls_personalizadas") or []
        if not isinstance(urls, list):
            sys.exit(f"Producto {p['id']}: 'urls_personalizadas' debe ser una lista.")
        for u in urls:
            if not isinstance(u, dict) or not all(isinstance(u.get(c), str) and u[c].strip() for c in ("tienda", "url", "selector_css")):
                sys.exit(f"Producto {p['id']}: cada URL necesita 'tienda', 'url' y 'selector_css'.")
            if not u["url"].startswith(("https://", "http://")):
                sys.exit(f"Producto {p['id']}: la URL '{u['url']}' debe empezar con https://.")
        p["urls_personalizadas"] = urls

        alertas = p.get("alertas", ALERTAS_POR_DEFECTO)
        if not isinstance(alertas, list) or not all(a in ALERTAS_VALIDAS for a in alertas):
            sys.exit(f"Producto {p['id']}: 'alertas' debe ser una lista de: {', '.join(ALERTAS_VALIDAS)}.")
        p["alertas"] = list(dict.fromkeys(alertas))
    return productos


def cargar_anterior() -> dict:
    """Último precios.json, para conservar el último precio conocido si las fuentes fallan."""
    try:
        datos = json.loads(ARCHIVO_PRECIOS.read_text(encoding="utf-8"))
        return {p["id"]: p for p in datos.get("productos", []) if isinstance(p, dict) and "id" in p}
    except (OSError, ValueError, AttributeError, TypeError, KeyError):
        return {}


def cargar_historial() -> dict:
    try:
        datos = json.loads(ARCHIVO_HISTORIAL.read_text(encoding="utf-8"))
        if isinstance(datos, dict) and isinstance(datos.get("productos"), dict):
            return datos
    except (OSError, ValueError):
        pass
    return {"productos": {}}


def guardar_precios(productos: list[dict], anterior: dict, momento: datetime) -> bool:
    """Escribe precios.json solo si cambió algún dato publicado. Devuelve True si escribió."""
    if [anterior.get(p["id"]) for p in productos] == productos and len(anterior) == len(productos):
        return False
    salida = {
        "actualizado_utc": iso(momento),
        "actualizado_mexico": hora_mexico(momento).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "moneda": "MXN",
        "productos": productos,
    }
    ARCHIVO_PRECIOS.write_text(json.dumps(salida, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return True


def guardar_historial(historial: dict, momento: datetime) -> None:
    historial["actualizado_utc"] = iso(momento)
    ARCHIVO_HISTORIAL.write_text(json.dumps(historial, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ---------- Mercado Libre (API oficial) ----------

def http_json(url: str, *, datos: bytes | None = None, cabeceras: dict | None = None) -> dict:
    peticion = urllib.request.Request(
        url,
        data=datos,
        headers={"Accept": "application/json", "User-Agent": USER_AGENT, **(cabeceras or {})},
    )
    with urllib.request.urlopen(peticion, timeout=TIMEOUT_HTTP_S) as respuesta:
        return json.load(respuesta)


def token_mercadolibre() -> str | None:
    """Token de aplicación si existen ML_CLIENT_ID y ML_CLIENT_SECRET (secrets del repo)."""
    cliente, secreto = os.environ.get("ML_CLIENT_ID"), os.environ.get("ML_CLIENT_SECRET")
    if not (cliente and secreto):
        return None
    cuerpo = urllib.parse.urlencode(
        {"grant_type": "client_credentials", "client_id": cliente, "client_secret": secreto}
    ).encode()
    try:
        respuesta = http_json(ML_TOKEN, datos=cuerpo, cabeceras={"Content-Type": "application/x-www-form-urlencoded"})
        return respuesta.get("access_token") or None
    except (OSError, ValueError) as error:
        print(f"[Mercado Libre] no se obtuvo el token: {primera_linea(error)}")
        return None


def cumple_filtro(titulo: str, precio: float | None, producto: dict) -> bool:
    """Precio sobre el mínimo, producto nuevo, todas las keywords obligatorias y ninguna excluida.
    El mínimo de precio descarta fundas y accesorios que no traen la palabra "funda"."""
    if precio is None or precio < producto["precio_minimo_filtro"]:
        return False
    texto = normalizar(titulo)
    texto_compacto = compactar(titulo)
    pedidas = normalizar(" ".join(producto["keywords_obligatorias"]))
    if any(contiene_palabra(texto, x) and x not in pedidas for x in NO_NUEVO):
        return False
    if any(contiene_palabra(texto, x) for x in producto["keywords_excluidas"]):
        return False
    for palabra in producto["keywords_obligatorias"]:
        if normalizar(palabra) in texto:
            continue
        palabra_compacta = compactar(palabra)  # "WH-1000XM5" también encuentra "WH1000XM5"
        if palabra_compacta and palabra_compacta in texto_compacto:
            continue
        return False
    return True


def buscar_mercadolibre(producto: dict, token: str | None) -> tuple[list[dict], str]:
    url = ML_BUSQUEDA + "?" + urllib.parse.urlencode({"q": producto["nombre"], "limit": MAX_RESULTADOS})
    cabeceras = {"Authorization": f"Bearer {token}"} if token else None
    try:
        datos = http_json(url, cabeceras=cabeceras)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            ayuda = "" if token else " (configura ML_CLIENT_ID y ML_CLIENT_SECRET)"
            return [], f"bloqueado: la API respondió {error.code}{ayuda}"
        return [], f"error: la API respondió {error.code}"
    except (OSError, ValueError) as error:
        return [], f"error de red: {primera_linea(error)}"

    candidatos = []
    for item in datos.get("results", []) if isinstance(datos, dict) else []:
        if not isinstance(item, dict) or item.get("currency_id") != "MXN":
            continue
        precio = item.get("price")
        titulo = item.get("title") or ""
        enlace = item.get("permalink") or ""
        if not isinstance(precio, (int, float)) or not enlace.startswith("https://"):
            continue
        if cumple_filtro(titulo, float(precio), producto):
            cantidad = item.get("available_quantity")
            disponible = cantidad > 0 if isinstance(cantidad, (int, float)) and not isinstance(cantidad, bool) else None
            candidatos.append({"precio": float(precio), "titulo": titulo, "url": enlace, "tienda": "Mercado Libre", "disponible": disponible})
    return candidatos, f"ok: {len(candidatos)} coincidencias"


# ---------- URLs personalizadas ----------

def leer_html(url: str) -> str:
    peticion = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"})
    with urllib.request.urlopen(peticion, timeout=TIMEOUT_HTTP_S) as respuesta:
        return respuesta.read(3_000_000).decode("utf-8", errors="replace")


def _buscar_producto_ld(nodo):
    if isinstance(nodo, list):
        for n in nodo:
            encontrado = _buscar_producto_ld(n)
            if encontrado:
                return encontrado
        return None
    if not isinstance(nodo, dict):
        return None
    tipos = nodo.get("@type")
    if "Product" in (tipos if isinstance(tipos, list) else [tipos]):
        return nodo
    return _buscar_producto_ld(nodo.get("@graph"))


DISPONIBILIDAD_AGOTADA = ("OutOfStock", "SoldOut", "Discontinued")
DISPONIBILIDAD_CON_STOCK = ("InStock", "LimitedAvailability", "PreOrder", "PreSale", "BackOrder", "OnlineOnly", "InStoreOnly")


def datos_jsonld(html: str) -> dict | None:
    """Precio, nombre, moneda y disponibilidad desde JSON-LD (Schema.org Product.offers)."""
    for bloque in re.findall(r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S | re.I):
        try:
            datos = json.loads(bloque)
        except ValueError:
            continue
        producto = _buscar_producto_ld(datos)
        if not producto:
            continue
        ofertas = producto.get("offers")
        for oferta in (ofertas if isinstance(ofertas, list) else [ofertas]):
            if not isinstance(oferta, dict):
                continue
            precio = parse_precio(oferta.get("price") or oferta.get("lowPrice"))
            if not precio:
                continue
            estado = str(oferta.get("availability") or "")
            if any(x in estado for x in DISPONIBILIDAD_AGOTADA):
                disponible = False
            elif any(x in estado for x in DISPONIBILIDAD_CON_STOCK):
                disponible = True
            else:
                disponible = None
            imagenes = producto.get("image")
            imagen = (imagenes[0] if imagenes else "") if isinstance(imagenes, list) else (imagenes or "")
            if isinstance(imagen, dict):
                imagen = imagen.get("url", "")
            return {
                "precio": precio,
                "nombre": str(producto.get("name") or ""),
                "moneda": str(oferta.get("priceCurrency") or "").upper(),
                "disponible": disponible,
                "imagen": str(imagen) if str(imagen).startswith(("https://", "http://")) else "",
            }
    return None


def precio_jsonld(html: str) -> tuple[float | None, str]:
    datos = datos_jsonld(html)
    return (datos["precio"], datos["nombre"]) if datos else (None, "")


async def leer_con_navegador(pagina, url: str, selector: str) -> float | None:
    await pagina.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_PAGINA_MS)
    titulo = (await pagina.title()).lower()
    if "captcha" in titulo or "robot" in titulo:
        raise PermissionError("la página pidió verificación (CAPTCHA)")
    await pagina.wait_for_selector(selector, state="attached", timeout=TIMEOUT_SELECTOR_MS)
    # El precio puede llenarse con JavaScript después de cargar: se reintenta hasta ver un número.
    limite = asyncio.get_running_loop().time() + TIMEOUT_SELECTOR_MS / 1000
    while True:
        texto = await pagina.eval_on_selector(selector, JS_TEXTO_VIGENTE)
        precio = parse_precio(texto)
        if precio is not None or asyncio.get_running_loop().time() > limite:
            return precio
        await asyncio.sleep(0.5)


async def leer_url(fuente: dict, pagina) -> tuple[list[dict], str]:
    """Primero JSON-LD (sin navegador). Si no hay, Playwright con el selector CSS."""
    url, tienda = fuente["url"], fuente["tienda"]
    try:
        html = await asyncio.to_thread(leer_html, url)
        datos = datos_jsonld(html)
        if datos:
            if datos["moneda"] and datos["moneda"] != "MXN":
                return [], f"moneda no soportada: {datos['moneda']} (solo MXN)"
            candidato = {"precio": datos["precio"], "titulo": datos["nombre"], "url": url, "tienda": tienda,
                         "disponible": datos["disponible"], "imagen": datos["imagen"]}
            return [candidato], "ok: JSON-LD" + (" (agotado)" if datos["disponible"] is False else "")
    except (OSError, ValueError) as error:
        print(f"    [{tienda}] lectura directa falló: {primera_linea(error)}")

    if pagina is None:
        return [], "sin navegador: no se pudo leer la página"
    try:
        precio = await leer_con_navegador(pagina, url, fuente["selector_css"])
    except PermissionError as error:
        return [], f"bloqueado: {error}"
    except PlaywrightTimeout:
        return [], "error: la página o el selector tardaron demasiado"
    except PlaywrightError as error:
        return [], f"error del navegador: {primera_linea(error)}"
    except Exception as error:  # una tienda rota nunca detiene al resto
        return [], f"error: {primera_linea(error)}"
    if precio is None:
        return [], "sin precio: el selector no contiene un número"
    return [{"precio": precio, "titulo": "", "url": url, "tienda": tienda}], "ok: selector CSS"


# ---------- Resultado por producto ----------

def top_tiendas(candidatos: list[dict]) -> list[dict]:
    """Mejor precio de cada tienda, del más barato al más caro (máximo 3)."""
    mejores: dict[str, dict] = {}
    for c in candidatos:
        actual = mejores.get(c["tienda"])
        if actual is None or c["precio"] < actual["precio"]:
            mejores[c["tienda"]] = c
    ordenados = sorted(mejores.values(), key=lambda c: c["precio"])[:3]
    return [{"tienda": c["tienda"], "precio": round(c["precio"], 2), "url": c["url"]} for c in ordenados]


def armar_resultado(producto: dict, fuentes: dict[str, tuple[list[dict], str]], previo: dict | None) -> dict:
    objetivo = producto["precio_objetivo"]
    candidatos = [c for lista, _ in fuentes.values() for c in lista]
    disponibles = [c for c in candidatos if c.get("disponible") is not False]
    # Un estado que no empieza con "ok" es un fallo de lectura. "ok: 0 coincidencias" no lo es.
    # Un bloqueo de Mercado Libre (sin credenciales) no cuenta: es una búsqueda, no una página fija,
    # y si no contara ningún producto agotado podría mostrarse nunca.
    fallo = any(not estado.startswith("ok") and not (tienda == "Mercado Libre" and estado.startswith("bloqueado"))
                for tienda, (_, estado) in fuentes.items())
    base = {
        "id": producto["id"],
        "nombre": producto["nombre"],
        "precio_objetivo": objetivo,
        "tags": producto["tags"],
        "alertas": producto.get("alertas", ALERTAS_POR_DEFECTO),
        "fuentes": {tienda: estado for tienda, (_, estado) in fuentes.items()},
    }
    if disponibles:
        mejor = min(disponibles, key=lambda c: c["precio"])
        precio = round(mejor["precio"], 2)
        return {**base, "mejor_precio": precio, "tienda": mejor["tienda"], "mejor_tienda": mejor["tienda"],
                "top_3_tiendas": top_tiendas(disponibles), "titulo": mejor["titulo"] or producto["nombre"],
                "url": mejor["url"], "en_oferta": precio <= objetivo, "vigente": True, "sin_stock": False, "error": False,
                "imagen": next((c.get("imagen") for c in disponibles if c.get("imagen")), None), "imagen_cambio": False}

    if candidatos and not fallo:
        # Todas las fuentes respondieron y las coincidencias están agotadas: no cuentan como oferta.
        # Si alguna fuente falló, no sabemos si hay stock, así que se usa el flujo de error de abajo.
        mejor = min(candidatos, key=lambda c: c["precio"])
        return {**base, "mejor_precio": None, "tienda": mejor["tienda"], "mejor_tienda": None, "top_3_tiendas": [],
                "titulo": mejor["titulo"] or producto["nombre"], "url": mejor["url"], "en_oferta": False,
                "vigente": True, "sin_stock": True, "error": False, "imagen": None, "imagen_cambio": False}

    # Ninguna fuente dio precio. Si hubo fallo, se conserva el último precio conocido como "dato anterior",
    # solo si su tienda sigue siendo una fuente activa (no arrastramos precios de tiendas retiradas).
    if previo and previo.get("tienda") in fuentes and isinstance(previo.get("mejor_precio"), (int, float)):
        precio = previo["mejor_precio"]
        return {**base, "mejor_precio": precio, "tienda": previo.get("tienda"), "mejor_tienda": previo.get("tienda"),
                "top_3_tiendas": [], "titulo": previo.get("titulo"), "url": previo.get("url"),
                "en_oferta": precio <= objetivo, "vigente": False, "sin_stock": False, "error": fallo,
                "imagen": None, "imagen_cambio": False}

    return {**base, "mejor_precio": None, "tienda": None, "mejor_tienda": None, "top_3_tiendas": [],
            "titulo": None, "url": None, "en_oferta": False, "vigente": False, "sin_stock": False, "error": fallo,
            "imagen": None, "imagen_cambio": False}


# ---------- Estadísticas y anomalías ----------

def tendencia(precios: list[float]) -> str | None:
    """Dirección de las últimas 5 lecturas válidas. Cambios menores a 1 % cuentan como estables."""
    ventana = precios[-5:]
    if len(ventana) < 2 or not ventana[0]:
        return None
    cambio = (ventana[-1] - ventana[0]) / ventana[0] * 100
    if cambio <= -1:
        return "bajando"
    if cambio >= 1:
        return "subiendo"
    return "estable"


def rango_24h(registros: list[dict], ahora: datetime) -> dict | None:
    """Mínimo y máximo de las lecturas válidas de las últimas 24 horas."""
    limite = ahora - timedelta(hours=24)
    precios = []
    for r in registros:
        if not isinstance(r.get("precio"), (int, float)) or r.get("anomalo"):
            continue
        try:
            instante = datetime.fromisoformat(str(r.get("t", "")).replace("Z", "+00:00"))
        except ValueError:
            continue
        if instante >= limite:
            precios.append(float(r["precio"]))
    return {"minimo": round(min(precios), 2), "maximo": round(max(precios), 2)} if precios else None


def estadisticas(registros: list[dict], objetivo: float, ahora: datetime | None = None) -> dict:
    """Estado y cifras a partir de la serie de precios. Las lecturas sospechosas no entran en las cifras."""
    precios = [float(r["precio"]) for r in registros
               if isinstance(r.get("precio"), (int, float)) and not isinstance(r.get("precio"), bool) and not r.get("anomalo")]
    ultimo = registros[-1] if registros else {}
    resumen = {"actual": None, "minimo_historico": None, "maximo_historico": None, "promedio": None,
               "delta_anterior_pct": None, "ahorro_vs_objetivo": None, "tendencia": None, "revisiones": len(precios),
               "rango_24h": rango_24h(registros, ahora or ahora_utc())}
    estado = "sin_precio"

    if precios:
        actual = precios[-1]
        previo = precios[-2] if len(precios) >= 2 else None
        minimo, maximo = min(precios), max(precios)
        resumen.update({
            "actual": round(actual, 2),
            "minimo_historico": round(minimo, 2),
            "maximo_historico": round(maximo, 2),
            "promedio": round(sum(precios) / len(precios), 2),
            "delta_anterior_pct": round((actual - previo) / previo * 100, 1) if previo else None,
            "ahorro_vs_objetivo": round((objetivo - actual) / objetivo * 100, 1) if objetivo else None,
            "tendencia": tendencia(precios),
        })
        if len(precios) >= 2 and actual == minimo and actual < maximo:
            estado = "minimo_historico"
        elif objetivo and actual <= objetivo:
            estado = "en_oferta"
        elif previo is not None and actual < previo:
            estado = "bajo"
        elif previo is not None and actual > previo:
            estado = "subio"
        else:
            estado = "igual"

    # La última revisión manda sobre el estado de precio.
    if ultimo.get("anomalo"):
        estado = "revisar"
    elif ultimo.get("sin_stock"):
        estado = "sin_stock"
    elif ultimo.get("error"):
        estado = "error_lectura"
    return {"estado": estado, **resumen}


def clasificar_anomalia(precio: float | None, registros: list[dict]) -> bool:
    """Caída de más de la mitad frente a la última lectura válida (posible error de lectura).
    Si la revisión siguiente confirma el mismo precio (±10 %), deja de ser sospechosa."""
    if precio is None:
        return False
    validos = [float(r["precio"]) for r in registros
               if isinstance(r.get("precio"), (int, float)) and not r.get("anomalo")]
    if not validos:
        return False
    ultimo = registros[-1] if registros else {}
    if ultimo.get("anomalo") and isinstance(ultimo.get("precio"), (int, float)):
        if abs(precio - ultimo["precio"]) <= TOLERANCIA_CONFIRMACION * ultimo["precio"]:
            return False
    return precio < validos[-1] * UMBRAL_CAIDA_ANOMALA


# ---------- Telegram (opcional) ----------

def enviar_telegram(texto: str) -> bool:
    """Devuelve True solo si Telegram confirmó el envío."""
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not (token and chat):
        return False
    cuerpo = urllib.parse.urlencode({"chat_id": chat, "text": texto, "disable_web_page_preview": "true"}).encode()
    try:
        respuesta = http_json(TELEGRAM.format(token=token), datos=cuerpo, cabeceras={"Content-Type": "application/x-www-form-urlencoded"})
        return bool(respuesta.get("ok"))
    except (OSError, ValueError) as error:
        print(f"[Telegram] no se envió el aviso: {primera_linea(error)}")
        return False


def detectar_eventos(resultado: dict, registros: list[dict], stats: dict) -> list[str]:
    """Eventos de alerta de esta revisión, según las reglas del producto.
    Una lectura sospechosa no dispara avisos de precio hasta que la siguiente la confirme."""
    alertas = resultado.get("alertas", ALERTAS_POR_DEFECTO)
    eventos = []
    precio = resultado["mejor_precio"]
    objetivo = resultado["precio_objetivo"]
    ultimo_anomalo = bool(registros and registros[-1].get("anomalo"))
    if resultado["vigente"] and precio is not None and not ultimo_anomalo:
        if "objetivo" in alertas and objetivo and precio <= objetivo:
            eventos.append("objetivo")
        if "minimo" in alertas and stats["estado"] == "minimo_historico":
            eventos.append("minimo")
        if "bajada" in alertas and (stats.get("delta_anterior_pct") or 0) < 0:
            eventos.append("bajada")
    if "disponibilidad" in alertas and len(registros) >= 2 and not resultado["error"]:
        if bool(registros[-2].get("sin_stock")) != bool(resultado["sin_stock"]):
            eventos.append("disponibilidad")
    if "imagen" in alertas and resultado.get("imagen_cambio"):
        eventos.append("imagen")
    return eventos


def aviso_telegram(resultado: dict, stats: dict, eventos: list[str] | None = None) -> str:
    if eventos is None:
        eventos = ["minimo" if stats["estado"] == "minimo_historico" else "objetivo"]
    lineas = [f"{resultado['nombre']}: {'; '.join(TEXTO_EVENTO[e] for e in eventos)}."]
    if resultado["mejor_precio"] is not None:
        lineas.append(f"${resultado['mejor_precio']:,.2f} MXN en {resultado['tienda']}")
        lineas.append(f"Objetivo: ${resultado['precio_objetivo']:,.2f} MXN")
    elif resultado["sin_stock"]:
        lineas.append("Sin stock por ahora.")
    if resultado.get("url"):
        lineas.append(resultado["url"])
    return "\n".join(lineas)


def carga_aviso(resultado: dict, stats: dict, eventos: list[str] | None = None) -> dict:
    """Cuerpo JSON del webhook: los mismos datos que el aviso de Telegram, para integrarlo donde quieras."""
    return {
        "producto": resultado["nombre"],
        "precio": resultado["mejor_precio"],
        "moneda": "MXN",
        "tienda": resultado["tienda"],
        "url": resultado["url"],
        "objetivo": resultado["precio_objetivo"],
        "estado": stats["estado"],
        "eventos": eventos or [],
    }


def enviar_webhook(carga: dict) -> bool:
    """POST JSON a WEBHOOK_URL (secreto opcional, debe ser https). True solo si responde 2xx."""
    destino = os.environ.get("WEBHOOK_URL", "")
    if not destino.startswith("https://"):
        return False
    peticion = urllib.request.Request(
        destino,
        data=json.dumps(carga, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    try:
        with urllib.request.urlopen(peticion, timeout=TIMEOUT_HTTP_S) as respuesta:
            return 200 <= respuesta.status < 300
    except (OSError, ValueError) as error:
        print(f"[Webhook] no se envió el aviso: {primera_linea(error)}")
        return False


# ---------- Ejecución ----------

async def main() -> None:
    productos = cargar_productos()
    anterior = cargar_anterior()
    historial = cargar_historial()
    token = await asyncio.to_thread(token_mercadolibre)
    momento = ahora_utc()

    navegador = None
    playwright = None
    pagina = None
    error_navegador = ""
    if any(p["urls_personalizadas"] for p in productos):
        try:
            playwright = await async_playwright().start()
            navegador = await playwright.chromium.launch(headless=True)
            pagina = await navegador.new_page(locale="es-MX", user_agent=USER_AGENT)
        except Exception as error:  # Chromium no instalado: se sigue solo con Mercado Libre
            error_navegador = primera_linea(error)
            print(f"[Navegador] no se pudo abrir: {error_navegador}")

    resultados = []
    try:
        for producto in productos:
            fuentes = {"Mercado Libre": await asyncio.to_thread(buscar_mercadolibre, producto, token)}
            for url in producto["urls_personalizadas"]:
                if pagina is None:
                    fuentes[url["tienda"]] = ([], f"no disponible: {error_navegador or 'sin navegador'}")
                else:
                    fuentes[url["tienda"]] = await leer_url(url, pagina)
            resultados.append(armar_resultado(producto, fuentes, anterior.get(producto["id"])))
    finally:
        for cerrar in (navegador.close if navegador else None, playwright.stop if playwright else None):
            if cerrar:
                try:
                    await cerrar()
                except Exception:
                    pass

    # Historial: un registro por revisión. Sin precio fresco se guarda vacío, para que el hueco se vea.
    for resultado in resultados:
        entrada = historial["productos"].setdefault(resultado["id"], {"registros": [], "ultimo_aviso_precio": None})
        entrada["nombre"] = resultado["nombre"]
        entrada["objetivo"] = resultado["precio_objetivo"]
        precio = resultado["mejor_precio"] if resultado["vigente"] and not resultado["sin_stock"] else None
        imagen_previa, imagen_nueva = entrada.get("imagen"), resultado.get("imagen")
        resultado["imagen_cambio"] = bool(imagen_previa and imagen_nueva and imagen_previa != imagen_nueva)
        if imagen_nueva:
            entrada["imagen"] = imagen_nueva
        anomalo = clasificar_anomalia(precio, entrada["registros"])
        if anomalo:
            resultado["en_oferta"] = False  # no se avisa hasta que la siguiente revisión lo confirme
        entrada["registros"].append({
            "t": iso(momento),
            "precio": precio,
            "tienda": resultado["tienda"] if precio is not None else None,
            "url": resultado["url"] if precio is not None else None,
            "sin_stock": resultado["sin_stock"],
            "error": resultado["error"],
            "anomalo": anomalo,
        })
        entrada["registros"] = entrada["registros"][-MAX_REGISTROS:]

    # Estadísticas, serie para la gráfica y avisos (una sola vez por bajada).
    for resultado in resultados:
        entrada = historial["productos"][resultado["id"]]
        stats = estadisticas(entrada["registros"], resultado["precio_objetivo"], momento)
        resultado["estadisticas"] = stats
        resultado["serie"] = [r["precio"] for r in entrada["registros"]
                              if r["precio"] is not None and not r.get("anomalo")][-SERIE_SPARKLINE:]

        eventos = detectar_eventos(resultado, entrada["registros"], stats)
        de_precio = [e for e in eventos if e in EVENTOS_DE_PRECIO]
        de_estado = [e for e in eventos if e not in EVENTOS_DE_PRECIO]

        def avisar(lista: list[str]) -> bool:
            enviado_telegram = enviar_telegram(aviso_telegram(resultado, stats, lista))
            enviado_webhook = enviar_webhook(carga_aviso(resultado, stats, lista))
            return enviado_telegram or enviado_webhook

        if de_precio:
            precio = resultado["mejor_precio"]
            previo_aviso = entrada.get("ultimo_aviso_precio")
            if previo_aviso is None or precio < previo_aviso * HISTERESIS_AVISO:
                if avisar(de_precio + de_estado):
                    entrada["ultimo_aviso_precio"] = precio
                    de_estado = []
        else:
            entrada["ultimo_aviso_precio"] = None  # al volver a subir, el siguiente bajón vuelve a avisar
        if de_estado:
            avisar(de_estado)  # cambios de disponibilidad o imagen: un aviso por cambio

        precio = resultado["mejor_precio"]
        if precio is not None:
            resumen = f"${precio:,.2f} en {resultado['tienda']}"
        else:
            resumen = "agotado" if resultado["sin_stock"] else "sin precio"
        marca = f" [{stats['estado']}]"
        vigencia = "" if resultado["vigente"] else " (dato anterior)"
        alerta = f" · avisos: {', '.join(eventos)}" if eventos else ""
        print(f"- {resultado['nombre']}: {resumen}{vigencia}{marca}{alerta}")
        for tienda, estado in resultado["fuentes"].items():
            print(f"    {tienda}: {estado}")

    guardar_historial(historial, momento)
    print("precios.json actualizado." if guardar_precios(resultados, anterior, momento) else "Sin cambios en precios.json.")
    print("historial.json actualizado.")


if __name__ == "__main__":
    asyncio.run(main())
