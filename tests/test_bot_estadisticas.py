"""Bot: disponibilidad en JSON-LD, resultado por tiendas, estadísticas y anomalías. No necesita internet."""
import os
import sys

from comun import Pruebas

import scraper as s

P = Pruebas()
os.environ.pop("WEBHOOK_URL", None)

prod = {"id": "k", "nombre": "Kindle Paperwhite", "precio_objetivo": 2800, "tags": ["lectura"]}

# JSON-LD: disponibilidad y precio
html_agotado = '<script type="application/ld+json">{"@type":"Product","name":"Kindle","offers":{"price":"2499.00","priceCurrency":"MXN","availability":"https://schema.org/OutOfStock"}}</script>'
d = s.datos_jsonld(html_agotado)
P.afirmar(d and d["precio"] == 2499.0 and d["disponible"] is False, "JSON-LD OutOfStock -> disponible False")
html_stock = html_agotado.replace("OutOfStock", "InStock")
P.afirmar(s.datos_jsonld(html_stock)["disponible"] is True, "JSON-LD InStock -> disponible True")
html_sin = html_agotado.replace(',"availability":"https://schema.org/OutOfStock"', "")
P.afirmar(s.datos_jsonld(html_sin)["disponible"] is None, "JSON-LD sin availability -> None")
P.afirmar(s.precio_jsonld(html_stock) == (2499.0, "Kindle"), "precio_jsonld compatible")
P.afirmar(s.datos_jsonld("<html></html>") is None, "sin JSON-LD -> None")

# Resultado: Mercado Libre con un agotado y uno disponible
f = {"Mercado Libre": ([
        {"precio": 2000.0, "titulo": "Kindle A", "url": "https://ml.com/a", "tienda": "Mercado Libre", "disponible": False},
        {"precio": 2400.0, "titulo": "Kindle B", "url": "https://ml.com/b", "tienda": "Mercado Libre", "disponible": True},
     ], "ok: 2 coincidencias"),
     "Tienda X": ([{"precio": 2300.0, "titulo": "", "url": "https://x.mx/p", "tienda": "Tienda X", "disponible": None}], "ok: selector CSS")}
r = s.armar_resultado(prod, f, None)
P.afirmar(r["mejor_precio"] == 2300.0 and r["tienda"] == "Tienda X", "el agotado no cuenta como mejor precio")
P.afirmar([t["tienda"] for t in r["top_3_tiendas"]] == ["Tienda X", "Mercado Libre"], "top_3_tiendas ordenado por tienda")
P.afirmar(r["mejor_tienda"] == "Tienda X" and r["sin_stock"] is False and r["error"] is False, "banderas en caso normal")

# Todo agotado -> sin_stock
f2 = {"Mercado Libre": ([{"precio": 2000.0, "titulo": "K", "url": "https://ml.com/a", "tienda": "Mercado Libre", "disponible": False}], "ok: 1 coincidencias")}
r2 = s.armar_resultado(prod, f2, None)
P.afirmar(r2["sin_stock"] is True and r2["mejor_precio"] is None and r2["en_oferta"] is False, "todo agotado -> sin_stock")

# Fallo con previo de la misma tienda -> dato anterior con error
f3 = {"Tienda X": ([], "error: la página tardó demasiado")}
r3 = s.armar_resultado(prod, f3, {"mejor_precio": 2300.0, "tienda": "Tienda X", "titulo": "t", "url": "https://x.mx/p"})
P.afirmar(r3["mejor_precio"] == 2300.0 and r3["vigente"] is False and r3["error"] is True, "fallo -> dato anterior y error")

# Fallo con previo de una tienda retirada -> nada
r4 = s.armar_resultado(prod, f3, {"mejor_precio": 3599.0, "tienda": "Amazon", "titulo": "t", "url": "https://amazon.com.mx/x"})
P.afirmar(r4["mejor_precio"] is None and r4["error"] is True, "tienda retirada no se arrastra")

# Cero coincidencias sin fallo -> sin error
r5 = s.armar_resultado(prod, {"Mercado Libre": ([], "ok: 0 coincidencias")}, None)
P.afirmar(r5["error"] is False and r5["mejor_precio"] is None, "0 coincidencias no es error")

# Estadísticas
def reg(*precios, **extra):
    return [{"precio": p, **extra} for p in precios]

st = s.estadisticas(reg(5000, 4500, 4000, 3500), 2800)
P.afirmar(st["estado"] == "minimo_historico" and st["tendencia"] == "bajando", "3500 es mínimo histórico y la tendencia baja")
P.afirmar(s.estadisticas(reg(5000, 4000, 4500, 4300), 2800)["estado"] == "bajo", "estado bajo")
P.afirmar(st["delta_anterior_pct"] == -12.5 and st["minimo_historico"] == 3500, "delta y mínimo histórico")
P.afirmar(s.estadisticas(reg(5000, 4000, 3000, 2500), 2800)["estado"] == "minimo_historico", "mínimo histórico")
P.afirmar(s.estadisticas(reg(3000, 3000), 2800)["estado"] == "igual", "igual")
P.afirmar(s.estadisticas(reg(2000, 2600, 2700), 2800)["estado"] == "en_oferta", "en oferta por objetivo")
P.afirmar(s.estadisticas(reg(3000, 2500), 2800)["ahorro_vs_objetivo"] == 10.7, "ahorro vs objetivo")
P.afirmar(s.estadisticas(reg(3000, 2500, 2500, 2500, 2500, 2500), 2800)["tendencia"] == "estable", "tendencia estable")
P.afirmar(s.estadisticas([{"precio": None, "sin_stock": True}], 2800)["estado"] == "sin_stock", "estado sin_stock")
P.afirmar(s.estadisticas(reg(3000) + [{"precio": None, "error": True}], 2800)["estado"] == "error_lectura", "estado error_lectura")
P.afirmar(s.estadisticas([], 2800)["estado"] == "sin_precio", "sin datos -> sin_precio")
P.afirmar(s.estadisticas(reg(3000) + [{"precio": 900, "anomalo": True}], 2800)["estado"] == "revisar", "anómala -> revisar")
P.afirmar(s.estadisticas(reg(3000) + [{"precio": 900, "anomalo": True}], 2800)["minimo_historico"] == 3000, "anómala no altera el mínimo")

# Anomalías
hist = reg(5000, 5000)
P.afirmar(s.clasificar_anomalia(2000, hist) is True, "caída de 60 % es sospechosa")
P.afirmar(s.clasificar_anomalia(4000, hist) is False, "caída de 20 % no es sospechosa")
sospechosa = hist + [{"precio": 2000, "anomalo": True}]
P.afirmar(s.clasificar_anomalia(2050, sospechosa) is False, "la siguiente revisión confirma el precio")
P.afirmar(s.clasificar_anomalia(5000, sospechosa) is False, "volver al precio normal no es anomalía")
P.afirmar(s.clasificar_anomalia(None, hist) is False, "sin precio no es anomalía")

# Webhook sin configurar o sin https
P.afirmar(s.enviar_webhook({"a": 1}) is False, "webhook sin configurar no envía")
os.environ["WEBHOOK_URL"] = "http://ejemplo.invalid/hook"
P.afirmar(s.enviar_webhook({"a": 1}) is False, "webhook http:// se rechaza")
os.environ.pop("WEBHOOK_URL")

# Una tienda falla y otra está agotada -> es error con dato anterior, no sin_stock
f6 = {"Tienda A": ([], "error: la página tardó demasiado"),
      "Tienda B": ([{"precio": 2500.0, "titulo": "K", "url": "https://b.mx/p", "tienda": "Tienda B", "disponible": False}], "ok: JSON-LD (agotado)")}
r6 = s.armar_resultado(prod, f6, {"mejor_precio": 1050.0, "tienda": "Tienda A", "titulo": "t", "url": "https://a.mx/p"})
P.afirmar(r6["error"] is True and r6["sin_stock"] is False and r6["mejor_precio"] == 1050.0, "fallo + agotado -> error con dato anterior, no sin_stock")
P.afirmar(s.estadisticas([{"precio": 1050.0}, {"precio": None, "error": True}], 2800)["estado"] == "error_lectura", "el error se muestra como error_lectura")

sys.exit(P.terminar())
