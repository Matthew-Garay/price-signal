"""Busca el precio más bajo de cada producto de productos.json en Mercado Libre
y Amazon México, y guarda el resultado en precios.json.

Las fallas de red, los bloqueos y los CAPTCHA nunca detienen el script: se
registra el motivo por tienda y se usa lo que haya respondido la otra. Si
ninguna tienda responde, se conserva el último precio conocido marcado con
"vigente": false. Solo un productos.json inválido termina con error.

precios.json se reescribe únicamente cuando cambian los datos de algún
producto, para que el workflow no haga un commit en cada ejecución.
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

ML_BUSQUEDA = "https://api.mercadolibre.com/sites/MLM/search"
ML_TOKEN = "https://api.mercadolibre.com/oauth/token"
AMAZON_BASE = "https://www.amazon.com.mx"
AMAZON_TARJETA = 'div[data-component-type="s-search-result"]'

TIMEOUT_HTTP_S = 20
TIMEOUT_PAGINA_MS = 30_000
TIMEOUT_RESULTADOS_MS = 15_000
MAX_RESULTADOS = 50

# Títulos que no son producto nuevo. Se descartan salvo que las keywords los pidan.
NO_NUEVO = ("reacondicionado", "reacondicionada", "renewed", "refurbished", "usado", "usada",
            "seminuevo", "seminueva", "open box")

# Se ejecuta dentro de la página de resultados de Amazon.
JS_AMAZON = """
(tarjetas) => tarjetas.slice(0, 30).map((t) => {
  const enlace = t.querySelector('h2 a') || t.querySelector('a[href*="/dp/"]');
  return {
    titulo: (t.querySelector('h2')?.textContent || '').trim(),
    href: enlace ? enlace.getAttribute('href') : '',
    precio: t.querySelector('.a-price .a-offscreen')?.textContent || '',
  };
})
"""


# ---------- Utilidades ----------

def ahora_utc() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def hora_mexico(momento: datetime) -> datetime:
    """Hora del centro de México. Desde 2022 no hay horario de verano: siempre CST (UTC-6)."""
    try:
        from zoneinfo import ZoneInfo
        return momento.astimezone(ZoneInfo("America/Mexico_City"))
    except Exception:  # sin base de datos de zonas horarias (p. ej. Windows sin tzdata)
        return momento.astimezone(timezone(timedelta(hours=-6), "CST"))


def normalizar(texto: str) -> str:
    """Minúsculas y sin acentos: "Audífonos" -> "audifonos"."""
    descompuesto = unicodedata.normalize("NFD", str(texto or ""))
    return "".join(c for c in descompuesto if unicodedata.category(c) != "Mn").lower()


def compactar(texto: str) -> str:
    """Solo letras y números: "WH-1000XM5" -> "wh1000xm5"."""
    return re.sub(r"[^a-z0-9]", "", normalizar(texto))


def cumple_filtro(titulo: str, precio: float | None, producto: dict) -> bool:
    """El título debe incluir todas las keywords, ser de producto nuevo y el precio
    superar el mínimo (esto último descarta fundas y accesorios)."""
    if precio is None or precio < producto["precio_minimo_filtro"]:
        return False
    texto = normalizar(titulo)
    texto_compacto = compactar(titulo)
    pedidas = normalizar(" ".join(producto["keywords_obligatorias"]))
    if any(re.search(rf"\b{x}\b", texto) and x not in pedidas for x in NO_NUEVO):
        return False
    for palabra in producto["keywords_obligatorias"]:
        if normalizar(palabra) in texto:
            continue
        # "WH-1000XM5" también debe encontrar "WH1000XM5" o "WH 1000 XM5".
        palabra_compacta = compactar(palabra)
        if palabra_compacta and palabra_compacta in texto_compacto:
            continue
        return False
    return True


def precio_mx(texto: str) -> float | None:
    """"$5,999.00" -> 5999.0. En México la coma separa miles y el punto, decimales."""
    encontrado = re.search(r"\d[\d,]*(?:\.\d+)?", texto or "")
    if not encontrado:
        return None
    try:
        return float(encontrado.group(0).replace(",", ""))
    except ValueError:
        return None


def primera_linea(error: Exception) -> str:
    return (str(error).strip().splitlines() or [type(error).__name__])[0][:200]


# ---------- Archivos ----------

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
    return productos


def cargar_anterior() -> dict:
    """Último precios.json, para conservar precios conocidos si las tiendas fallan."""
    try:
        datos = json.loads(ARCHIVO_PRECIOS.read_text(encoding="utf-8"))
        return {p["id"]: p for p in datos.get("productos", []) if isinstance(p, dict) and "id" in p}
    except (OSError, ValueError, AttributeError, TypeError):
        return {}


def guardar(productos: list[dict], anterior: dict) -> bool:
    """Escribe precios.json solo si cambió algún producto. Devuelve True si escribió."""
    if [anterior.get(p["id"]) for p in productos] == productos and len(anterior) == len(productos):
        return False
    momento = ahora_utc()
    salida = {
        "actualizado_utc": momento.isoformat().replace("+00:00", "Z"),
        "actualizado_mexico": hora_mexico(momento).strftime("%Y-%m-%d %H:%M:%S %Z"),
        "moneda": "MXN",
        "productos": productos,
    }
    ARCHIVO_PRECIOS.write_text(json.dumps(salida, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return True


# ---------- Mercado Libre (API oficial) ----------

def http_json(url: str, *, datos: bytes | None = None, cabeceras: dict | None = None) -> dict:
    peticion = urllib.request.Request(
        url,
        data=datos,
        headers={"Accept": "application/json", "User-Agent": "monitor-precios/1.0", **(cabeceras or {})},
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
    except (OSError, ValueError) as error:  # URLError y HTTPError heredan de OSError
        print(f"[Mercado Libre] no se obtuvo el token: {primera_linea(error)}")
        return None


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
            candidatos.append({"precio": float(precio), "titulo": titulo, "url": enlace})
    return candidatos, f"ok: {len(candidatos)} coincidencias"


# ---------- Amazon (navegador headless) ----------

def enlace_amazon(href: str) -> str | None:
    """Enlace directo /dp/ASIN, también desde los anuncios patrocinados."""
    if not href:
        return None
    asin = re.search(r"/dp/([A-Z0-9]{10})", urllib.parse.unquote(href))
    if asin:
        return f"{AMAZON_BASE}/dp/{asin.group(1)}"
    completo = urllib.parse.urljoin(AMAZON_BASE, href)
    return completo if completo.startswith(AMAZON_BASE + "/") else None


async def buscar_amazon(pagina, producto: dict) -> tuple[list[dict], str]:
    url = f"{AMAZON_BASE}/s?" + urllib.parse.urlencode({"k": producto["nombre"]})
    try:
        await pagina.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_PAGINA_MS)
        if await pagina.locator("form[action*='validateCaptcha']").count():
            return [], "bloqueado: Amazon pidió CAPTCHA"
        try:
            await pagina.wait_for_selector(AMAZON_TARJETA, timeout=TIMEOUT_RESULTADOS_MS)
        except PlaywrightTimeout:
            return [], "sin resultados legibles (posible bloqueo o cambio de diseño)"
        filas = await pagina.eval_on_selector_all(AMAZON_TARJETA, JS_AMAZON)
    except PlaywrightTimeout:
        return [], "error: la página tardó demasiado"
    except PlaywrightError as error:
        return [], f"error del navegador: {primera_linea(error)}"

    candidatos = []
    for fila in filas or []:
        precio = precio_mx(fila.get("precio", ""))
        enlace = enlace_amazon(fila.get("href", ""))
        titulo = fila.get("titulo", "")
        if enlace and cumple_filtro(titulo, precio, producto):
            candidatos.append({"precio": precio, "titulo": titulo, "url": enlace})
    return candidatos, f"ok: {len(candidatos)} coincidencias"


# ---------- Resultado por producto ----------

def armar_resultado(producto: dict, fuentes: dict[str, tuple[list[dict], str]], previo: dict | None) -> dict:
    objetivo = producto["precio_objetivo"]
    candidatos = [{**c, "tienda": tienda} for tienda, (lista, _) in fuentes.items() for c in lista]
    base = {
        "id": producto["id"],
        "nombre": producto["nombre"],
        "precio_objetivo": objetivo,
        "fuentes": {tienda: estado for tienda, (_, estado) in fuentes.items()},
    }

    if candidatos:
        mejor = min(candidatos, key=lambda c: c["precio"])
        precio = round(mejor["precio"], 2)
        return {**base, "mejor_precio": precio, "tienda": mejor["tienda"], "titulo": mejor["titulo"],
                "url": mejor["url"], "en_oferta": precio <= objetivo, "vigente": True}

    # Ninguna tienda respondió: se conserva el último precio conocido, marcado como no vigente.
    if previo and isinstance(previo.get("mejor_precio"), (int, float)):
        precio = previo["mejor_precio"]
        return {**base, "mejor_precio": precio, "tienda": previo.get("tienda"), "titulo": previo.get("titulo"),
                "url": previo.get("url"), "en_oferta": precio <= objetivo, "vigente": False}

    return {**base, "mejor_precio": None, "tienda": None, "titulo": None, "url": None,
            "en_oferta": False, "vigente": False}


async def main() -> None:
    productos = cargar_productos()
    anterior = cargar_anterior()
    token = await asyncio.to_thread(token_mercadolibre)

    playwright = navegador = pagina = None
    error_navegador = ""
    try:
        playwright = await async_playwright().start()
        navegador = await playwright.chromium.launch(headless=True)
        pagina = await navegador.new_page(locale="es-MX")
    except Exception as error:  # Chromium no instalado o no arranca: se sigue solo con Mercado Libre
        error_navegador = primera_linea(error)
        print(f"[Amazon] no se pudo abrir el navegador: {error_navegador}")

    resultados = []
    try:
        for producto in productos:
            if pagina:
                ml, amazon = await asyncio.gather(
                    asyncio.to_thread(buscar_mercadolibre, producto, token),
                    buscar_amazon(pagina, producto),
                )
            else:
                ml = await asyncio.to_thread(buscar_mercadolibre, producto, token)
                amazon = ([], f"no disponible: {error_navegador}")
            resultado = armar_resultado(producto, {"Mercado Libre": ml, "Amazon": amazon}, anterior.get(producto["id"]))
            resultados.append(resultado)

            precio = resultado["mejor_precio"]
            resumen = f"${precio:,.2f} en {resultado['tienda']}" if precio is not None else "sin precio"
            marca = " [OFERTA]" if resultado["en_oferta"] else ""
            vigencia = "" if resultado["vigente"] else " (dato anterior)"
            print(f"- {producto['nombre']}: {resumen}{vigencia}{marca}")
            for tienda, estado in resultado["fuentes"].items():
                print(f"    {tienda}: {estado}")
    finally:
        for cerrar in (navegador.close if navegador else None, playwright.stop if playwright else None):
            if cerrar:
                try:
                    await cerrar()
                except Exception:
                    pass

    print("precios.json actualizado." if guardar(resultados, anterior) else "Sin cambios en precios.json.")


if __name__ == "__main__":
    asyncio.run(main())
