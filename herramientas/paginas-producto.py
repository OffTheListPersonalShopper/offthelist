"""Crea una página por producto, la foto para compartir, el catálogo de
Google Shopping y el mapa del sitio, a partir de catalog.json.

    python herramientas/paginas-producto.py

Genera:
  p/<id>.html     Página del producto (foto, precio, botones). Al compartir
                  el enlace, WhatsApp e Instagram muestran su foto.
  p/img/<id>.jpg  Foto 1200x630 para la vista previa al compartir.
  feed.xml        Catálogo para Google Merchant Center (Google Shopping).
  sitemap.xml     Páginas del sitio + páginas de productos.

GitHub Actions lo corre solo cada vez que cambia el catálogo. Necesita
Pillow para las fotos (pip install pillow); sin Pillow usa la foto original.
"""

from __future__ import annotations

import html
import json
import re
import shutil
import unicodedata
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

RAIZ = Path(__file__).resolve().parent.parent
SITIO = "https://offthelistpersonalshopper.github.io/offthelist/"
WHATSAPP = "16465381517"
PLANTILLA = RAIZ / "belleza.html"  # de aquí salen encabezado, pie y scripts

CATEGORIAS = {
    "entrega-inmediata": "Entrega inmediata",
    "promociones": "Promociones",
    "belleza": "Belleza",
    "perfumes": "Perfumes",
    "vitaminas": "Vitaminas",
    "accesorios": "Accesorios",
    "ropa": "Ropa",
    "calzado": "Calzado",
}
# Categoría de Google para cada página (ayuda a ubicar el producto).
CATEGORIA_GOOGLE = {
    "belleza": "Health & Beauty > Personal Care > Cosmetics",
    "perfumes": "Health & Beauty > Personal Care > Cosmetics > Perfume & Cologne",
    "vitaminas": "Health & Beauty > Health Care > Fitness & Nutrition > Vitamins & Supplements",
    "accesorios": "Home & Garden > Kitchen & Dining > Tableware > Drinkware",
}
ID_VALIDO = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$")


def leer_marcas() -> list[str]:
    """La misma lista de marcas que usa products.js para el filtro."""
    js = (RAIZ / "products.js").read_text(encoding="utf-8")
    bloque = re.search(r"KNOWN_BRANDS = \[(.*?)\];", js, re.S)
    return re.findall(r'"([^"]+)"', bloque.group(1)) if bloque else []


def normalizar(texto: str) -> str:
    texto = unicodedata.normalize("NFD", str(texto or ""))
    texto = "".join(c for c in texto if unicodedata.category(c) != "Mn")
    return texto.replace("’", "'").replace("`", "'").replace("´", "'").lower()


def adivinar_marca(producto: dict, marcas: list[str]) -> str:
    propia = str(producto.get("marca") or producto.get("brand") or "").strip()
    if propia:
        return propia
    nombre = normalizar(producto.get("name"))
    for marca in marcas:
        if re.search(r"(^|[^a-z])" + re.escape(normalizar(marca)) + r"([^a-z]|$)", nombre):
            return marca
    return ""


def precio_de(producto: dict) -> int:
    tallas = [t.strip() for t in str(producto.get("sizes") or "").split(",") if t.strip()]
    if tallas and all(":" in t for t in tallas):
        precios = [int(float(re.sub(r"[^\d.]", "", t.split(":", 1)[1]) or 0)) for t in tallas]
        return min(precios) if precios else 0
    try:
        return int(float(producto.get("price") or 0))
    except ValueError:
        return 0


def precio_original(producto: dict, precio: int) -> int:
    try:
        original = int(float(producto.get("original_price") or 0))
    except ValueError:
        return 0
    return original if original > precio else 0


def cop(valor: int) -> str:
    return "$" + f"{valor:,}".replace(",", ".")


def url_absoluta(ruta: str) -> str:
    ruta = str(ruta or "").strip()
    if not ruta:
        return ""
    if re.match(r"^https?://", ruta):
        return ruta
    from urllib.parse import quote

    return SITIO + quote(ruta.lstrip("./"))


def webp_de(ruta: str) -> str:
    """La versión WebP liviana, si existe junto a la original."""
    if not ruta or re.match(r"^https?://", ruta):
        return ruta
    webp = Path(ruta).with_suffix(".webp").as_posix()
    return webp if (RAIZ / webp).exists() else ruta


def foto_para_compartir(producto_id: str, ruta: str) -> str:
    """Foto 1200x630 con el producto centrado sobre fondo crema."""
    origen = RAIZ / ruta if ruta and not re.match(r"^https?://", ruta) else None
    if not origen or not origen.exists():
        return url_absoluta(ruta)
    try:
        from PIL import Image
    except ImportError:
        return url_absoluta(ruta)

    destino = RAIZ / "p" / "img" / f"{producto_id}.jpg"
    destino.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(origen) as foto:
        foto = foto.convert("RGBA")
        lienzo = Image.new("RGB", (1200, 630), (251, 246, 239))
        foto.thumbnail((1080, 560), Image.LANCZOS)
        x = (1200 - foto.width) // 2
        y = (630 - foto.height) // 2
        lienzo.paste(foto, (x, y), foto)
        lienzo.save(destino, "JPEG", quality=84, optimize=True, progressive=True)
    return SITIO + f"p/img/{producto_id}.jpg"


def bloque(texto: str, inicio: str, fin: str) -> str:
    a = texto.index(inicio)
    b = texto.index(fin, a) + len(fin)
    return texto[a:b]


def main() -> None:
    catalogo = json.loads((RAIZ / "catalog.json").read_text(encoding="utf-8"))["products"]
    plantilla = PLANTILLA.read_text(encoding="utf-8")
    encabezado = bloque(plantilla, '<header class="site-header">', "</header>")
    pie = bloque(plantilla, '<footer class="site-footer">', "</footer>")
    estilos = re.search(r'<link rel="stylesheet" href="styles\.css[^"]*" />', plantilla).group(0)
    anuncio = re.search(r'<script src="anuncio\.js[^"]*"></script>', plantilla).group(0)
    scripts = "\n    ".join(re.findall(r'<script src="(?!anuncio)[^"]+"></script>', plantilla))
    marcas = leer_marcas()

    carpeta = RAIZ / "p"
    if carpeta.exists():
        shutil.rmtree(carpeta)
    carpeta.mkdir()

    vistos: set[str] = set()
    productos = []
    for fila in catalogo:
        pid = str(fila.get("id") or "").strip()
        categorias = [c.strip().lower() for c in str(fila.get("category") or "").split(",") if c.strip()]
        if (
            not pid
            or pid in vistos
            or not ID_VALIDO.match(pid)
            or str(fila.get("active", "")).lower() == "no"
            or not any(c in CATEGORIAS for c in categorias)
        ):
            continue
        vistos.add(pid)
        precio = precio_de(fila)
        original = precio_original(fila, precio)
        categoria = next(c for c in categorias if c in CATEGORIAS)
        if original and "promociones" not in categorias:
            categorias.append("promociones")
        productos.append(
            {
                "id": pid,
                "nombre": str(fila.get("name") or "Producto Off the List").strip(),
                "desc": str(fila.get("desc") or "").strip(),
                "precio": precio,
                "original": original,
                "desde": bool(re.search(r":", str(fila.get("sizes") or "")))
                or "calzado" in categorias
                or str(fila.get("desde") or "").strip().lower() in ("si", "sí", "x"),
                "img": str(fila.get("img") or "").strip(),
                "disponible": str(fila.get("stock") or "").lower() != "no",
                "categoria": categoria,
                "marca": adivinar_marca(fila, marcas),
            }
        )

    for p in productos:
        escribir_pagina(p, encabezado, pie, estilos, anuncio, scripts)

    escribir_feed(productos)
    escribir_sitemap(productos)
    escribir_fechas(productos)
    print(f"{len(productos)} páginas de producto, feed.xml y sitemap.xml listos.")


def escribir_pagina(p, encabezado, pie, estilos, anuncio, scripts) -> None:
    e = html.escape
    url = SITIO + f"p/{p['id']}.html"
    foto_share = foto_para_compartir(p["id"], p["img"])
    foto = webp_de(p["img"])
    precio_txt = ("Desde " if p["desde"] else "") + cop(p["precio"]) if p["precio"] else "Precio por confirmar"
    titulo = f"{p['nombre']} · {precio_txt} | Off the List"
    resumen = p["desc"] or f"{p['nombre']}, original de Estados Unidos. Pídelo por WhatsApp con Off the List."
    resumen_corto = resumen if len(resumen) <= 160 else resumen[:157].rsplit(" ", 1)[0] + "…"
    categoria_nombre = CATEGORIAS[p["categoria"]]
    tienda = f"{p['categoria']}.html?producto={p['id']}"
    mensaje = (
        f"Hola Off the List ✨ Me interesa \"{p['nombre']}\""
        + ("" if p["disponible"] else ", que aparece agotado. ¿Me lo pueden conseguir por encargo?")
        + f"\n{url}"
    )
    from urllib.parse import quote

    wa = f"https://wa.me/{WHATSAPP}?text={quote(mensaje)}"

    datos = {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": p["nombre"],
        "description": resumen,
        "sku": p["id"],
        "url": url,
        "offers": {
            "@type": "Offer",
            "url": url,
            "priceCurrency": "COP",
            "price": p["precio"],
            "itemCondition": "https://schema.org/NewCondition",
            "availability": "https://schema.org/InStock" if p["disponible"] else "https://schema.org/BackOrder",
            "seller": {"@type": "Organization", "name": "Off the List"},
        },
    }
    if p["img"]:
        datos["image"] = [url_absoluta(p["img"])]
    if p["marca"]:
        datos["brand"] = {"@type": "Brand", "name": p["marca"]}
    migas = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Inicio", "item": SITIO},
            {"@type": "ListItem", "position": 2, "name": categoria_nombre, "item": SITIO + p["categoria"] + ".html"},
            {"@type": "ListItem", "position": 3, "name": p["nombre"], "item": url},
        ],
    }
    ld = lambda d: json.dumps(d, ensure_ascii=False).replace("</", "<\\/")

    imagen = (
        f'<img src="{e(foto)}" alt="{e(p["nombre"])}" width="600" height="600" fetchpriority="high" />'
        if foto
        else f'<span class="initial">{e(p["nombre"][:1])}</span>'
    )
    original = f'<span class="price-original">{cop(p["original"])}</span>' if p["original"] else ""
    estado = (
        '<span class="pdp-stock">Disponible</span>'
        if p["disponible"]
        else '<span class="pdp-stock is-out">Agotado · lo conseguimos por encargo</span>'
    )
    boton = (
        f"""<button type="button" class="btn btn-primary" onclick="window.PRODUCTS_READY.then(() => openProductModal('{e(p["id"])}'))">Agregar al carrito</button>"""
        if p["disponible"]
        else ""
    )

    pagina = f"""<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <!-- Página creada por herramientas/paginas-producto.py: no editar a mano. -->
    <base href="../" />
    <title>{e(titulo)}</title>
    <meta name="description" content="{e(resumen_corto)}" />
    <link rel="canonical" href="{url}" />
    <meta property="og:type" content="product" />
    <meta property="og:site_name" content="Off the List" />
    <meta property="og:locale" content="es_CO" />
    <meta property="og:title" content="{e(p['nombre'])} · {e(precio_txt)}" />
    <meta property="og:description" content="{e(resumen_corto)}" />
    <meta property="og:url" content="{url}" />
    <meta property="og:image" content="{e(foto_share)}" />
    <meta property="og:image:alt" content="{e(p['nombre'])}" />
    <meta property="product:price:amount" content="{p['precio']}" />
    <meta property="product:price:currency" content="COP" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="{e(p['nombre'])} · {e(precio_txt)}" />
    <meta name="twitter:image" content="{e(foto_share)}" />
    <link rel="icon" type="image/png" sizes="32x32" href="multimedia/marca/favicon-32.png" />
    <link rel="apple-touch-icon" href="multimedia/marca/favicon-180.png" />
    <meta name="theme-color" content="#fbf6ef" />
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,500&family=Jost:wght@300;400;500;600&display=swap" />
    {estilos}
    <script type="application/ld+json">{ld(datos)}</script>
    <script type="application/ld+json">{ld(migas)}</script>
  </head>

  <body>
    {anuncio}
    {encabezado}

    <main class="pdp">
      <div class="container">
        <nav class="pdp-crumbs" aria-label="Estás en">
          <a href="index.html">Inicio</a> › <a href="{p['categoria']}.html">{e(categoria_nombre)}</a> › {e(p['nombre'])}
        </nav>
        <div class="pdp-grid">
          <div class="pdp-media">{imagen}</div>
          <div class="pdp-info">
            {f'<p class="pdp-brand">{e(p["marca"])}</p>' if p["marca"] else ""}
            <h1>{e(p['nombre'])}</h1>
            <p class="pdp-price">{original}{e(precio_txt)}</p>
            {estado}
            <p class="pdp-desc">{e(p['desc'])}</p>
            <div class="pdp-actions">
              {boton}
              <a class="btn btn-wa" href="{e(wa)}" target="_blank" rel="noopener">{"Pedir por WhatsApp" if p["disponible"] else "Pedir por encargo"}</a>
              <a class="btn btn-outline" href="{e(tienda)}">Ver más de {e(categoria_nombre.lower())}</a>
              <button type="button" class="wish-btn pdp-wish" data-wish-id="{e(p['id'])}" aria-pressed="false" onclick="toggleWishlist('{e(p['id'])}')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.9 4 7.4 4c2 0 3.5 1.1 4.6 2.7C13.1 5.1 14.6 4 16.6 4c3.5 0 5.8 3.6 4.6 7.1-1.7 4.8-9.2 9.4-9.2 9.4z"/></svg>
                Guardar en mi lista
              </button>
            </div>
            <ul class="pdp-notes">
              <li>✓ Producto 100% original de Estados Unidos</li>
              <li>✓ Enviamos a toda Colombia</li>
              <li>✓ Paga con Bancolombia o tarjeta</li>
            </ul>
          </div>
        </div>
      </div>
    </main>

    {pie}

    {scripts}
  </body>
</html>
"""
    (RAIZ / "p" / f"{p['id']}.html").write_text(pagina, encoding="utf-8", newline="\n")


def escribir_feed(productos) -> None:
    x = xml_escape
    items = []
    for p in productos:
        if not p["precio"] or not p["img"]:
            continue  # Google no acepta productos sin precio o sin foto.
        campos = [
            f"<g:id>{x(p['id'])}</g:id>",
            f"<g:title>{x(p['nombre'][:150])}</g:title>",
            f"<g:description>{x((p['desc'] or p['nombre'])[:5000])}</g:description>",
            f"<g:link>{x(SITIO + 'p/' + p['id'] + '.html')}</g:link>",
            f"<g:image_link>{x(url_absoluta(p['img']))}</g:image_link>",
            f"<g:availability>{'in_stock' if p['disponible'] else 'backorder'}</g:availability>",
            f"<g:condition>new</g:condition>",
            f"<g:identifier_exists>no</g:identifier_exists>",
        ]
        if p["original"]:
            campos.append(f"<g:price>{p['original']}.00 COP</g:price>")
            campos.append(f"<g:sale_price>{p['precio']}.00 COP</g:sale_price>")
        else:
            campos.append(f"<g:price>{p['precio']}.00 COP</g:price>")
        if p["marca"]:
            campos.append(f"<g:brand>{x(p['marca'])}</g:brand>")
        if p["categoria"] in CATEGORIA_GOOGLE:
            campos.append(f"<g:google_product_category>{x(CATEGORIA_GOOGLE[p['categoria']])}</g:google_product_category>")
        campos.append(f"<g:product_type>{x(CATEGORIAS[p['categoria']])}</g:product_type>")
        items.append("    <item>\n      " + "\n      ".join(campos) + "\n    </item>")

    feed = f"""<?xml version="1.0" encoding="UTF-8"?>
<!-- Catálogo para Google Merchant Center. Lo crea herramientas/paginas-producto.py. -->
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>Off the List</title>
    <link>{SITIO}</link>
    <description>Productos originales de Estados Unidos con entrega en Colombia.</description>
{chr(10).join(items)}
  </channel>
</rss>
"""
    (RAIZ / "feed.xml").write_text(feed, encoding="utf-8", newline="\n")


def escribir_fechas(productos) -> None:
    """fechas.json: día en que cada producto apareció por primera vez.
    La página lo usa para poner la etiqueta "Nuevo" durante 7 días."""
    import datetime

    ruta = RAIZ / "fechas.json"
    try:
        fechas = json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        fechas = {}
    hoy = datetime.date.today().isoformat()
    for p in productos:
        fechas.setdefault(p["id"], hoy)
    ruta.write_text(json.dumps(dict(sorted(fechas.items())), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def escribir_sitemap(productos) -> None:
    ruta = RAIZ / "sitemap.xml"
    actual = ruta.read_text(encoding="utf-8") if ruta.exists() else ""
    fijas = [
        linea.strip()
        for linea in actual.splitlines()
        if linea.strip().startswith("<url>") and "/p/" not in linea
    ]
    productos_xml = [
        f"<url><loc>{xml_escape(SITIO + 'p/' + p['id'] + '.html')}</loc></url>" for p in productos
    ]
    contenido = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"  {u}\n" for u in fijas + productos_xml)
        + "</urlset>\n"
    )
    ruta.write_text(contenido, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
