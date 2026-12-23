"""Bot: lectura de precios, filtros de palabras clave y JSON-LD con @graph. No necesita internet."""
import sys

from comun import Pruebas

import scraper as s

P = Pruebas()

# Lectura de precios en distintos formatos
for valor, esperado in [("$1,299.50", 1299.5), ("1.299,50", 1299.5), ("$4,699.00", 4699.0), ("12,99", 12.99),
                        ("1,299", 1299.0), ("4699", 4699.0), (4699, 4699.0), ("sin precio", None), ("0", None)]:
    P.afirmar(s.parse_precio(valor) == esperado, f"parse {valor!r}")

# Filtro por palabras clave y precio mínimo
prod = {"keywords_obligatorias": ["sony", "wh-1000xm5"],
        "keywords_excluidas": ["funda", "estuche", "repuesto", "reacondicionado"],
        "precio_minimo_filtro": 3000}
P.afirmar(s.cumple_filtro("Audífonos Sony WH-1000XM5 negro", 4599, prod), "acepta Sony XM5 negro")
P.afirmar(s.cumple_filtro("Sony WH1000XM5 inalámbricos", 4900, prod), "acepta sin guion WH1000XM5")
P.afirmar(not s.cumple_filtro("Funda Sony WH-1000XM5", 4500, prod), "rechaza funda")
P.afirmar(not s.cumple_filtro("Sony WH-1000XM5 reacondicionado", 4000, prod), "rechaza reacondicionado")
P.afirmar(not s.cumple_filtro("Sony WH-1000XM5", 199, prod), "rechaza precio bajo")
P.afirmar(not s.cumple_filtro("Sony WH-1000XM4", 4000, prod), "rechaza otro modelo")

# JSON-LD con @graph y JSON roto
ld = '<html><script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":"Product","name":"Consola","offers":[{"@type":"Offer","price":"5199.00"}]}]}</script></html>'
P.afirmar(s.precio_jsonld(ld) == (5199.0, "Consola"), "JSON-LD con @graph")
P.afirmar(s.precio_jsonld("<script type='application/ld+json'>{roto</script>") == (None, ""), "JSON-LD roto no truena")


# Estadísticas con otros valores
def regs(*precios):
    return [{"precio": p} for p in precios]


e = s.estadisticas(regs(5000, 4800, 4500), 4600)
P.afirmar(e["estado"] == "minimo_historico", "4500 es mínimo histórico")
e = s.estadisticas(regs(5000, 4800, 5100), 4600)
P.afirmar(e["estado"] == "subio" and e["delta_anterior_pct"] == round((5100 - 4800) / 4800 * 100, 1), "estado subio con delta")
e = s.estadisticas(regs(5000, 4000, 4500), 4600)
P.afirmar(e["estado"] == "en_oferta", "en oferta por objetivo")
P.afirmar(s.estadisticas(regs(6000, 5800), 4600)["estado"] == "minimo_historico", "mínimo histórico al bajar")
e = s.estadisticas(regs(3000, 4000, 3500), 2800)
P.afirmar(e["estado"] == "bajo" and e["ahorro_vs_objetivo"] < 0, "bajo cuando no alcanza el objetivo")
P.afirmar(s.estadisticas([{"precio": None}], 100)["estado"] == "sin_precio", "sin precios -> sin_precio")
e = s.estadisticas(regs(100, 200, 300), 0)
P.afirmar(e["promedio"] == 200 and e["minimo_historico"] == 100 and e["maximo_historico"] == 300, "promedio y min/máx")

sys.exit(P.terminar())
