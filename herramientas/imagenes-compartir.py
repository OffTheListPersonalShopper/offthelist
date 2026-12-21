"""Imágenes para compartir cada categoría (WhatsApp, Facebook...).

Crea multimedia/compartir/<categoria>.jpg (1200x630) con el nombre de la
categoría y las fotos de sus primeros productos, tomadas de catalog.json.
La copia automática del catálogo (GitHub) lo corre cada vez, así que la
imagen cambia sola cuando cambian los productos.

Uso, desde la carpeta del sitio (necesita Pillow):
    python herramientas/imagenes-compartir.py
"""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

RAIZ = Path(__file__).resolve().parent.parent
FUENTES = Path(__file__).resolve().parent / "fuentes"
SALIDA = RAIZ / "multimedia" / "compartir"

CATEGORIAS = {
    "calzado": ("Calzado", "Tenis originales por encargo"),
    "accesorios": ("Accesorios", "Originales de Estados Unidos"),
    "belleza": ("Belleza", "Maquillaje y cuidado original"),
    "perfumes": ("Perfumes", "Fragancias originales"),
    "vitaminas": ("Vitaminas", "Suplementos originales de EE. UU."),
    "promociones": ("Promociones", "Precios especiales por tiempo limitado"),
    "entrega-inmediata": ("Entrega inmediata", "Ya están en Colombia"),
    "ropa": ("Ropa", "Prendas originales de Estados Unidos"),
}

CREMA = (251, 246, 239)
TINTA = (58, 42, 27)
TINTA_SUAVE = (108, 88, 67)
DORADO = (192, 147, 86)
BORDE = (238, 223, 200)


def fuente(nombre: str, tamano: int, peso: int | None = None):
    font = ImageFont.truetype(str(FUENTES / nombre), tamano)
    if peso:
        try:
            font.set_variation_by_axes([peso])
        except (OSError, AttributeError):
            pass
    return font


def fotos_por_categoria(productos) -> dict[str, list[Path]]:
    fotos: dict[str, list[Path]] = {c: [] for c in CATEGORIAS}
    for p in productos:
        if str(p.get("active", "")).strip().lower() == "no":
            continue
        img = str(p.get("img") or "").strip()
        ruta = RAIZ / img if img else None
        if not ruta or not ruta.is_file():
            continue
        for categoria in str(p.get("category") or "").split(","):
            categoria = categoria.strip().lower()
            if categoria in fotos and ruta not in fotos[categoria]:
                fotos[categoria].append(ruta)
    return fotos


def crear(nombre: str, titulo: str, lema: str, fotos: list[Path]) -> None:
    ancho, alto = 1200, 630
    im = Image.new("RGB", (ancho, alto), CREMA)
    dibujo = ImageDraw.Draw(im)
    dibujo.rectangle([0, 0, ancho, 8], fill=DORADO)

    logo = Image.open(RAIZ / "multimedia" / "marca" / "logo-icono.webp").convert("RGBA")
    logo.thumbnail((150, 80))
    im.paste(logo, (70, 60), logo)

    tamano = 84 if len(titulo) <= 12 else 66
    dibujo.text((70, 165), titulo, font=fuente("CormorantGaramond.ttf", tamano, 500), fill=TINTA)
    dibujo.text((72, 275), lema, font=fuente("CormorantGaramond-Italic.ttf", 36, 500), fill=TINTA_SUAVE)
    dibujo.text((72, 515), "Off the List · Personal shopper", font=fuente("CormorantGaramond-Italic.ttf", 34, 500), fill=DORADO)

    lado = 300
    posiciones = [(600, 40), (880, 190), (600, 330)] if len(fotos) >= 3 else [(590, 165), (890, 165)]
    for ruta, (x, y) in zip(fotos[:3], posiciones):
        foto = Image.open(ruta).convert("RGBA")
        foto = ImageOps.contain(foto, (lado - 30, lado - 30))
        tarjeta = Image.new("RGB", (lado - 10, lado - 10), (255, 255, 255))
        tarjeta.paste(foto, ((tarjeta.width - foto.width) // 2, (tarjeta.height - foto.height) // 2), foto)
        im.paste(Image.new("RGB", (tarjeta.width + 4, tarjeta.height + 4), BORDE), (x - 2, y - 2))
        im.paste(tarjeta, (x, y))

    SALIDA.mkdir(parents=True, exist_ok=True)
    im.save(SALIDA / f"{nombre}.jpg", quality=84, optimize=True, progressive=True)


def main() -> None:
    productos = json.loads((RAIZ / "catalog.json").read_text(encoding="utf-8"))["products"]
    fotos = fotos_por_categoria(productos)
    hechas = []
    for clave, (titulo, lema) in CATEGORIAS.items():
        if fotos[clave]:
            crear(clave, titulo, lema, fotos[clave])
            hechas.append(clave)
    # Encargos: una foto de varias categorías.
    mezcla = [fotos[c][0] for c in ("belleza", "perfumes", "calzado", "vitaminas") if fotos[c]]
    if mezcla:
        crear("encargos", "Encargos", "Lo que quieras de Estados Unidos", mezcla)
        hechas.append("encargos")
    print("Imágenes para compartir:", ", ".join(hechas))


if __name__ == "__main__":
    main()
