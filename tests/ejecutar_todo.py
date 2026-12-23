"""Ejecuta todas las pruebas de tests/ y muestra un resumen.

Uso (desde la raíz del proyecto):
    python tests/ejecutar_todo.py
"""
import os
import subprocess
import sys
import time
from pathlib import Path

CARPETA = Path(__file__).resolve().parent


def main() -> int:
    archivos = sorted(CARPETA.glob("test_*.py"))
    entorno = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    fallidos = []
    for archivo in archivos:
        inicio = time.time()
        resultado = subprocess.run([sys.executable, str(archivo)], capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", env=entorno)
        segundos = time.time() - inicio
        if resultado.returncode == 0:
            ultima = resultado.stdout.strip().splitlines()[-1:] or [""]
            print(f"[OK]    {archivo.name} ({segundos:.0f} s) {ultima[0]}")
        else:
            fallidos.append(archivo.name)
            print(f"[FALLO] {archivo.name} ({segundos:.0f} s)")
            print(resultado.stdout)
            print(resultado.stderr[-3000:])
    total = len(archivos)
    print(f"\n{total - len(fallidos)} de {total} archivos de prueba pasaron.")
    return 1 if fallidos else 0


if __name__ == "__main__":
    sys.exit(main())
