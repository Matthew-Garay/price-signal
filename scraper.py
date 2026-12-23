"""PricePulse: vigila precios y guarda su historial.

Fuentes por producto:
- Mercado Libre México, con la API pública de búsqueda (filtrada por keywords y precio mínimo).
- URLs exactas que tú elijas (urls_personalizadas): primero se intenta el JSON-LD (offers.price);
  si no existe, se abre la página con Playwright y se lee el selector CSS ignorando precios tachados.

Amazon no se consulta: sus términos de uso no permiten el raspado automático.

Salidas:
- precios.json: foto actual de cada producto, con estadísticas (lo que muestra la extensión).
- historial.json: un registro por revisión y producto, con la serie completa de precios.
- Telegram (opcional, con TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID): aviso cuando un producto entra en oferta
  o marca un mínimo histórico. Solo avisa una vez por bajada.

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
USER_AGENT = "Mozilla/5.0 (compatible; PricePulse/2.0)"

TIMEOUT_HTTP_S = 20
TIMEOUT_PAGINA_MS = 30_000
TIMEOUT_SELECTOR_MS = 15_000
MAX_RESULTADOS = 50
MAX_REGISTROS = 400        # registros de historial por producto
SERIE_SPARKLINE = 30       # puntos que se envían a la extensión para la mini gráfica
ESTADOS_OFERTA = ("en_oferta", "minimo_historico")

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
            candidatos.append({"precio": float(precio), "titulo": titulo, "url": enlace, "tienda": "Mercado Libre"})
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


def precio_jsonld(html: str) -> tuple[float | None, str]:
    """Precio y nombre desde JSON-LD (Schema.org Product.offers.price)."""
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
            if isinstance(oferta, dict):
                precio = parse_precio(oferta.get("price") or oferta.get("lowPrice"))
                if precio:
                    return precio, str(producto.get("name") or "")
    return None, ""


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
        precio, nombre = precio_jsonld(html)
        if precio:
            return [{"precio": precio, "titulo": nombre, "url": url, "tienda": tienda}], "ok: JSON-LD"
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

def armar_resultado(producto: dict, fuentes: dict[str, tuple[list[dict], str]], previo: dict | None) -> dict:
    objetivo = producto["precio_objetivo"]
    candidatos = [c for lista, _ in fuentes.values() for c in lista]
    base = {
        "id": producto["id"],
        "nombre": producto["nombre"],
        "precio_objetivo": objetivo,
        "tags": producto["tags"],
        "fuentes": {tienda: estado for tienda, (_, estado) in fuentes.items()},
    }
    if candidatos:
        mejor = min(candidatos, key=lambda c: c["precio"])
        precio = round(mejor["precio"], 2)
        return {**base, "mejor_precio": precio, "tienda": mejor["tienda"], "titulo": mejor["titulo"] or producto["nombre"],
                "url": mejor["url"], "en_oferta": precio <= objetivo, "vigente": True}

    # Ninguna fuente respondió: se conserva el último precio conocido, marcado como no vigente.
    if previo and isinstance(previo.get("mejor_precio"), (int, float)):
        precio = previo["mejor_precio"]
        return {**base, "mejor_precio": precio, "tienda": previo.get("tienda"), "titulo": previo.get("titulo"),
                "url": previo.get("url"), "en_oferta": precio <= objetivo, "vigente": False}

    return {**base, "mejor_precio": None, "tienda": None, "titulo": None, "url": None,
            "en_oferta": False, "vigente": False}


# ---------- Estadísticas ----------

def estadisticas(registros: list[dict], objetivo: float) -> dict:
    """Calcula estado y cifras a partir de la serie de precios del historial."""
    precios = [r["precio"] for r in registros if isinstance(r.get("precio"), (int, float))]
    if not precios:
        return {"estado": "sin_precio", "minimo": None, "maximo": None, "promedio": None,
                "cambio_pct": None, "ahorro_objetivo_pct": None, "revisiones": 0}
    actual = precios[-1]
    previo = precios[-2] if len(precios) >= 2 else None
    minimo, maximo = min(precios), max(precios)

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

    return {
        "estado": estado,
        "minimo": round(minimo, 2),
        "maximo": round(maximo, 2),
        "promedio": round(sum(precios) / len(precios), 2),
        "cambio_pct": round((actual - previo) / previo * 100, 1) if previo else None,
        "ahorro_objetivo_pct": round((objetivo - actual) / objetivo * 100, 1) if objetivo else None,
        "revisiones": len(precios),
    }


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


def aviso_telegram(resultado: dict, stats: dict) -> str:
    etiqueta = "mínimo histórico" if stats["estado"] == "minimo_historico" else "en oferta"
    lineas = [
        f"¡{resultado['nombre']} {etiqueta}!",
        f"${resultado['mejor_precio']:,.2f} MXN en {resultado['tienda']}",
        f"Objetivo: ${resultado['precio_objetivo']:,.2f} MXN",
    ]
    if resultado.get("url"):
        lineas.append(resultado["url"])
    return "\n".join(lineas)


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
        entrada["registros"].append({
            "t": iso(momento),
            "precio": resultado["mejor_precio"] if resultado["vigente"] else None,
            "tienda": resultado["tienda"] if resultado["vigente"] else None,
            "url": resultado["url"] if resultado["vigente"] else None,
        })
        entrada["registros"] = entrada["registros"][-MAX_REGISTROS:]

    # Estadísticas, serie para la gráfica y avisos (una sola vez por bajada).
    for resultado in resultados:
        entrada = historial["productos"][resultado["id"]]
        stats = estadisticas(entrada["registros"], resultado["precio_objetivo"])
        resultado["estadisticas"] = stats
        resultado["serie"] = [r["precio"] for r in entrada["registros"] if r["precio"] is not None][-SERIE_SPARKLINE:]

        if stats["estado"] in ESTADOS_OFERTA and resultado["vigente"]:
            precio = resultado["mejor_precio"]
            previo_aviso = entrada.get("ultimo_aviso_precio")
            if (previo_aviso is None or precio < previo_aviso) and enviar_telegram(aviso_telegram(resultado, stats)):
                entrada["ultimo_aviso_precio"] = precio
        else:
            entrada["ultimo_aviso_precio"] = None  # al volver a subir, el siguiente bajón vuelve a avisar

        precio = resultado["mejor_precio"]
        resumen = f"${precio:,.2f} en {resultado['tienda']}" if precio is not None else "sin precio"
        marca = f" [{stats['estado']}]"
        vigencia = "" if resultado["vigente"] else " (dato anterior)"
        print(f"- {resultado['nombre']}: {resumen}{vigencia}{marca}")
        for tienda, estado in resultado["fuentes"].items():
            print(f"    {tienda}: {estado}")

    guardar_historial(historial, momento)
    print("precios.json actualizado." if guardar_precios(resultados, anterior, momento) else "Sin cambios en precios.json.")
    print("historial.json actualizado.")


if __name__ == "__main__":
    asyncio.run(main())
