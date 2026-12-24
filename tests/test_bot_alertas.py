"""Bot: reglas de alerta por producto, eventos, mensajes, histéresis e imagen. No necesita internet."""
import json
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from comun import Pruebas

import scraper as s

P = Pruebas()
ahora = datetime(2026, 12, 23, 12, 0, tzinfo=timezone.utc)


def iso(dias=0, horas=0):
    return (ahora - timedelta(days=dias, hours=horas)).isoformat().replace("+00:00", "Z")


def res(precio, alertas=("objetivo", "minimo", "bajada", "disponibilidad", "imagen"), objetivo=2800,
        sin_stock=False, error=False, imagen_cambio=False, vigente=True):
    return {"nombre": "Kindle", "mejor_precio": precio, "precio_objetivo": objetivo, "tienda": "Tienda A",
            "url": "https://a.mx/p", "alertas": list(alertas), "sin_stock": sin_stock, "error": error,
            "vigente": vigente, "imagen_cambio": imagen_cambio}


# Validación de alertas en productos.json (se usa un archivo temporal, no el del proyecto)
tmp = Path(tempfile.mkdtemp(prefix="ps-alertas-"))
s.ARCHIVO_PRODUCTOS = tmp / "productos.json"
base = {"id": "a", "nombre": "A", "keywords_obligatorias": ["a"], "precio_minimo_filtro": 0, "precio_objetivo": 10}
s.ARCHIVO_PRODUCTOS.write_text(json.dumps([{**base}]), encoding="utf-8")
P.afirmar(s.cargar_productos()[0]["alertas"] == ["objetivo", "minimo"], "alertas por defecto")
s.ARCHIVO_PRODUCTOS.write_text(json.dumps([{**base, "alertas": ["bajada", "bajada", "imagen"]}]), encoding="utf-8")
P.afirmar(s.cargar_productos()[0]["alertas"] == ["bajada", "imagen"], "alertas sin repetir")
s.ARCHIVO_PRODUCTOS.write_text(json.dumps([{**base, "alertas": ["sms"]}]), encoding="utf-8")
try:
    s.cargar_productos()
    P.afirmar(False, "alerta desconocida se rechaza")
except SystemExit:
    P.afirmar(True, "alerta desconocida se rechaza")

# Eventos
reg = [{"t": iso(1), "precio": 3000}, {"t": iso(), "precio": 2500}]
st = s.estadisticas(reg, 2800, ahora)
P.afirmar(set(s.detectar_eventos(res(2500), reg, st)) >= {"objetivo", "bajada"}, "objetivo y bajada")
P.afirmar("bajada" not in s.detectar_eventos(res(2500, alertas=("objetivo",)), reg, st), "la regla bajada se respeta si no está activa")
P.afirmar(s.detectar_eventos(res(2500, alertas=()), reg, st) == [], "sin reglas no hay avisos")
reg_min = [{"t": iso(2), "precio": 3000}, {"t": iso(1), "precio": 2800}, {"t": iso(), "precio": 2500}]
P.afirmar("minimo" in s.detectar_eventos(res(2500), reg_min, s.estadisticas(reg_min, 2800, ahora)), "mínimo histórico")
reg_stock = [{"t": iso(1), "precio": 3000, "sin_stock": False}, {"t": iso(), "precio": None, "sin_stock": True}]
ev = s.detectar_eventos(res(None, sin_stock=True), reg_stock, s.estadisticas(reg_stock, 2800, ahora))
P.afirmar("disponibilidad" in ev, "agotado dispara disponibilidad")
reg_vuelve = [{"t": iso(1), "precio": None, "sin_stock": True}, {"t": iso(), "precio": 3000, "sin_stock": False}]
P.afirmar("disponibilidad" in s.detectar_eventos(res(3000), reg_vuelve, s.estadisticas(reg_vuelve, 2800, ahora)), "vuelve a tener stock dispara disponibilidad")
P.afirmar("imagen" in s.detectar_eventos(res(3000, imagen_cambio=True), reg_vuelve, s.estadisticas(reg_vuelve, 2800, ahora)), "cambio de imagen dispara imagen")
P.afirmar("imagen" not in s.detectar_eventos(res(3000, alertas=("objetivo",), imagen_cambio=True), reg_vuelve, s.estadisticas(reg_vuelve, 2800, ahora)), "imagen sólo si la regla está activa")
reg_anom = [{"t": iso(1), "precio": 3000}, {"t": iso(), "precio": 900, "anomalo": True}]
P.afirmar(s.detectar_eventos(res(900), reg_anom, s.estadisticas(reg_anom, 2800, ahora)) == [], "una lectura sospechosa no avisa precio")

# Rango de 24 horas
regs = [{"t": iso(0, 2), "precio": 3000}, {"t": iso(0, 1), "precio": 2600}, {"t": iso(3), "precio": 1000}]
P.afirmar(s.rango_24h(regs, ahora) == {"minimo": 2600.0, "maximo": 3000.0}, "rango de 24 h ignora lecturas antiguas")
P.afirmar(s.rango_24h([{"t": iso(3), "precio": 1}], ahora) is None, "sin lecturas recientes no hay rango")

# Mensajes
txt = s.aviso_telegram(res(2500), {"estado": "en_oferta"}, ["objetivo", "bajada"])
P.afirmar("alcanzó tu precio objetivo" in txt and "bajó de precio" in txt and "$2,500.00" in txt, "mensaje con motivos y precio")
txt2 = s.aviso_telegram(res(None, sin_stock=True), {"estado": "sin_stock"}, ["disponibilidad"])
P.afirmar("Sin stock por ahora." in txt2 and "cambió su disponibilidad" in txt2, "mensaje de agotado")
P.afirmar(s.carga_aviso(res(2500), {"estado": "en_oferta"}, ["objetivo"])["eventos"] == ["objetivo"], "webhook incluye eventos")

# Histéresis: el mismo precio no vuelve a avisar; una bajada de 0.2 % tampoco
P.afirmar(not (2495 < 2500 * s.HISTERESIS_AVISO), "bajada de 0.2 % no pasa la histéresis")
P.afirmar(2400 < 2500 * s.HISTERESIS_AVISO, "bajada de 4 % sí pasa la histéresis")

# Imagen en JSON-LD
html = '<script type="application/ld+json">{"@type":"Product","name":"K","image":["https://img.mx/a.jpg"],"offers":{"price":"2499","priceCurrency":"MXN","availability":"InStock"}}</script>'
P.afirmar(s.datos_jsonld(html)["imagen"] == "https://img.mx/a.jpg", "imagen desde JSON-LD")
html2 = html.replace('["https://img.mx/a.jpg"]', '{"@type":"ImageObject","url":"https://img.mx/b.jpg"}')
P.afirmar(s.datos_jsonld(html2)["imagen"] == "https://img.mx/b.jpg", "imagen como ImageObject")

# Un bloqueo (robots, captcha) cuenta como fallo: no se afirma que esté agotado
fml = {"Tienda B": ([], "bloqueado: robots.txt del sitio no permite leer esta página"),
       "Tienda A": ([{"precio": 2600.0, "titulo": "K", "url": "https://a.mx/p", "tienda": "Tienda A", "disponible": False}], "ok: JSON-LD (agotado)")}
rml = s.armar_resultado({"id": "k", "nombre": "K", "precio_objetivo": 2800, "tags": []}, fml, None)
P.afirmar(rml["sin_stock"] is False and rml["error"] is True, "un bloqueo impide afirmar agotado")
rsolo = s.armar_resultado({"id": "k", "nombre": "K", "precio_objetivo": 2800, "tags": []}, {"Tienda B": ([], "bloqueado: captcha")}, None)
P.afirmar(rsolo["error"] is True and rsolo["sin_stock"] is False, "un bloqueo sin otras fuentes es error, no sin precio")
rsin = s.armar_resultado({"id": "k", "nombre": "K", "precio_objetivo": 2800, "tags": []}, {}, None)
P.afirmar(rsin["error"] is False and rsin["mejor_precio"] is None, "producto sin tiendas configuradas no es error")
fx = {"Tienda B": ([], "error: la página tardó demasiado"),
      "Tienda A": ([{"precio": 2600.0, "titulo": "K", "url": "https://a.mx/p", "tienda": "Tienda A", "disponible": False}], "ok: JSON-LD (agotado)")}
rx = s.armar_resultado({"id": "k", "nombre": "K", "precio_objetivo": 2800, "tags": []}, fx, None)
P.afirmar(rx["error"] is True and rx["sin_stock"] is False, "otra tienda fallida sí impide afirmar agotado")

sys.exit(P.terminar())
