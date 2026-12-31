<div align="center">

<img src="docs/icon.png" alt="Logo de Price Signal" width="88">

# Price Signal

**Sigue el precio de los productos que eliges y te avisa cuando bajan, con una extensión de Chrome y un bot que corre en GitHub Actions.**

Chrome Manifest V3 &nbsp;·&nbsp; JavaScript y Python &nbsp;·&nbsp; Sin cuentas

<br>

<table>
  <tr>
    <td width="33%" align="center" valign="top"><img src="docs/capturas/01-lista.png" alt="Lista de productos seguidos con su precio" width="260"><br><sub><b>Lista</b> · tus productos y su precio</sub></td>
    <td width="33%" align="center" valign="top"><img src="docs/capturas/02-metricas.png" alt="Pestaña de métricas" width="260"><br><sub><b>Métricas</b> · historial y promedios</sub></td>
    <td width="33%" align="center" valign="top"><img src="docs/capturas/04-ajustes.png" alt="Página de ajustes" width="260"><br><sub><b>Ajustes</b> · avisos, idioma y moneda</sub></td>
  </tr>
</table>

</div>

<br>

## Cómo instalar

<table>
  <tr>
    <td width="50%" valign="top"><a href="#opción-1--extensión-de-chrome-recomendada"><b>1 · Extensión de Chrome</b></a><br><sub>Para la mayoría: sigues productos desde el navegador.</sub></td>
    <td width="50%" valign="top"><a href="#opción-2--bot-de-precios"><b>2 · Bot de precios</b></a><br><sub>Para revisar precios con la PC apagada, en GitHub Actions.</sub></td>
  </tr>
</table>

### Opción 1 · Extensión de Chrome (recomendada)

**1.** Descarga el repositorio con **Code → Download ZIP** y descomprímelo.

**2.** Abre `chrome://extensions` y activa **Modo de desarrollador**.

**3.** Pulsa **Cargar descomprimida** y elige la carpeta `extension-chrome/`.

### Opción 2 · Bot de precios

- Corre en GitHub Actions cada 3 horas (`.github/workflows/monitorear.yml`), y también se puede lanzar a mano.
- Lee solo las URLs exactas que indiques en `productos.json` (plantilla en `productos.ejemplo.json`), en este orden: JSON-LD, OpenGraph, selector CSS guardado y, como último recurso, precios comunes de la página.
- Guarda `precios.json` (foto actual) e `historial.json` (una entrada por revisión).
- Avisos opcionales por Telegram y por webhook. Se configuran como secretos de GitHub con estos nombres: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` y `WEBHOOK_URL`. No se guardan valores en el repositorio.

Instalación local: `pip install -r requirements.txt` y luego `python -m playwright install chromium`.

## Requisitos

<table>
  <tr>
    <td align="center" valign="top" width="56"><img src="assets/requirements/chrome.svg" alt="" width="40" height="40"></td>
    <td valign="top"><b>Google Chrome</b><br><sub>O un navegador basado en Chromium.</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="56"><img src="assets/requirements/python.svg" alt="" width="40" height="40"></td>
    <td valign="top"><b>Python 3.12 (solo para el bot)</b><br><sub>Es la versión que usa GitHub Actions.</sub></td>
  </tr>
</table>

## Qué hace

- Sigue productos pegando su enlace, o capturando el precio en la página de la tienda.
- Guarda historial, mínimo y promedio, y calcula el costo total con envío e impuestos.
- Avisa cuando un producto alcanza tu precio objetivo, llega a un mínimo histórico o baja más de tu umbral.
- Recomienda la tienda más barata entre las que sigues para cada producto.
- Lee el precio de la página que tienes abierta con el botón "Leer pestaña abierta".
- Sugiere vincular otras tiendas del producto cuando las visitas (puedes apagarlo en Ajustes).
- Exporta a CSV y guarda un respaldo JSON.

## Límites conocidos

- Solo revisa mientras Chrome está abierto.
- Respeta `robots.txt` y marca como bloqueado un producto cuya tienda muestra captcha o pide inicio de sesión.
- Mercado Libre y Amazon no se leen en segundo plano. Mercado Libre puede leerse con el botón "Leer pestaña abierta" mientras su página exacta está abierta. Amazon está excluido por sus términos de uso.

Más detalles de permisos y datos en [PRIVACIDAD.md](PRIVACIDAD.md). Textos de la ficha de la Chrome Web Store en [tienda/textos.md](tienda/textos.md).

## Pruebas

```
python tests/ejecutar_todo.py
node --test tests/pruebas.js
```

Las pruebas de la extensión usan Chromium y un servidor HTTPS local. El detalle está en [tests/README.md](tests/README.md).

## Publicar

- Cambios al repositorio: `.\publicar.ps1 "mensaje"` (añade todo, hace commit, integra `origin/main` y sube).
- Paquete para la tienda: comprime el contenido de `extension-chrome/` (sin la carpeta contenedora) en un ZIP dentro de `build/`, que no se versiona.

## Estructura del proyecto

```text
price-signal/
├── extension-chrome/            extensión (Manifest V3)
├── scraper.py                   bot de precios
├── productos.json               productos que revisa el bot
├── precios.json · historial.json  resultados del bot
├── tests/                       pruebas de la extensión y del bot
├── tienda/                      textos y capturas para la Chrome Web Store
├── docs/                        página del proyecto
└── .github/workflows/           revisión programada
```

Más documentos: [CHANGELOG.md](CHANGELOG.md) · [PRIVACIDAD.md](PRIVACIDAD.md)

## Preguntas frecuentes

<details>
<summary><b>¿Funciona con Amazon?</b></summary>

No. Está excluido por sus términos de uso.

</details>

<details>
<summary><b>¿Y con Mercado Libre?</b></summary>

Sí, con el botón <b>Leer pestaña abierta</b> mientras tienes abierta la página del producto.

</details>

<details>
<summary><b>¿Revisa precios con Chrome cerrado?</b></summary>

La extensión no. El bot de GitHub Actions sí.

</details>

## Contacto

<div align="center">

<a href="https://matthew-garay.github.io/price-signal/" title="Página del proyecto"><img src="assets/contact/web.svg" alt="Página del proyecto" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://github.com/Matthew-Garay" title="GitHub"><img src="assets/contact/github.svg" alt="GitHub" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://www.linkedin.com/in/matthewgarayperez/" title="LinkedIn"><img src="assets/contact/linkedin.svg" alt="LinkedIn" width="52" height="52"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="mailto:1911.garay.perez@gmail.com" title="Gmail"><img src="assets/contact/gmail.svg" alt="Gmail" width="52" height="52"></a>

</div>

<br>

---

<div align="center">

<sub><b>Price Signal</b> &nbsp;·&nbsp; <a href="LICENSE">Licencia MIT</a></sub>

</div>
