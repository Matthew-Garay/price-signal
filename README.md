# Price Signal

Price Signal es una extensión de Chrome (Manifest V3) para seguir precios de productos que tú eliges, y un bot que revisa URLs exactas y guarda su historial en GitHub Actions.

## Extensión de Chrome (`extension-chrome/`)

**Instalar en modo desarrollador**

1. Abre `chrome://extensions` y activa **Modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige la carpeta `extension-chrome/`.

**Qué hace**

- Sigue productos pegando su enlace, o capturando el precio en la página de la tienda.
- Guarda historial, mínimo y promedio, y calcula el costo total con envío e impuestos.
- Avisa cuando un producto alcanza tu precio objetivo, llega a un mínimo histórico o baja más de tu umbral.
- Recomienda la tienda más barata entre las que sigues para cada producto.
- Lee el precio de la página que tienes abierta con el botón "Leer pestaña abierta".
- Sugiere vincular otras tiendas del producto cuando las visitas (puedes apagarlo en Ajustes).
- Exporta a CSV y guarda un respaldo JSON.

**Límites conocidos**

- Solo revisa mientras Chrome está abierto.
- Respeta `robots.txt` y marca como bloqueado un producto cuya tienda muestra captcha o pide inicio de sesión.
- Mercado Libre y Amazon no se leen en segundo plano. Mercado Libre puede leerse con el botón "Leer pestaña abierta" mientras su página exacta está abierta. Amazon está excluido por sus términos de uso.

Más detalles de permisos y datos en [PRIVACIDAD.md](PRIVACIDAD.md). Textos de la ficha de la Chrome Web Store en [tienda/textos.md](tienda/textos.md).

## Bot de precios (`scraper.py`)

- Corre en GitHub Actions cada 3 horas (`.github/workflows/monitorear.yml`), y también se puede lanzar a mano.
- Lee solo las URLs exactas que indiques en `productos.json` (plantilla en `productos.ejemplo.json`), en este orden: JSON-LD, OpenGraph, selector CSS guardado y, como último recurso, precios comunes de la página.
- Guarda `precios.json` (foto actual) e `historial.json` (una entrada por revisión).
- Avisos opcionales por Telegram y por webhook. Se configuran como secretos de GitHub con estos nombres: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` y `WEBHOOK_URL`. No se guardan valores en el repositorio.

Instalación local: `pip install -r requirements.txt` y luego `python -m playwright install chromium`.

## Pruebas

```
python tests/ejecutar_todo.py
node --test tests/pruebas.js
node --test tests/test_parser.mjs
```

Las pruebas de la extensión usan Chromium y un servidor HTTPS local. El detalle está en [tests/README.md](tests/README.md).

## Publicar

- Cambios al repositorio: `.\publicar.ps1 "mensaje"` (añade todo, hace commit, integra `origin/main` y sube).
- Paquete para la tienda: comprime el contenido de `extension-chrome/` (sin la carpeta contenedora) en un ZIP dentro de `build/`, que no se versiona.

## Historial de cambios

Ver [CHANGELOG.md](CHANGELOG.md).

## Licencia

MIT. Ver [LICENSE](LICENSE).
