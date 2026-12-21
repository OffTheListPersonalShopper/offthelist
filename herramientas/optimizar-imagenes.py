"""Crea la versión .webp de cada jpg/png de multimedia/ y regenera image-manifest.js.

Además crea una versión pequeña (<nombre>-480.webp) para las tarjetas del
catálogo: el celular descarga la foto del tamaño que muestra.

Uso (necesita Pillow: pip install pillow):
    python herramientas/optimizar-imagenes.py .
"""
import json, os, sys
from PIL import Image, ImageOps

root = sys.argv[1]
media = os.path.join(root, "multimedia")
manifest = {}
small = {}
SMALL_SIDE = 480
before = after = 0
for dirpath, _, files in os.walk(media):
    for f in files:
        name, ext = os.path.splitext(f)
        if ext.lower() not in (".jpg", ".jpeg", ".png") or f == "logo.jpg" or "compartir" in dirpath:
            continue
        src = os.path.join(dirpath, f)
        rel = os.path.relpath(src, root).replace("\\", "/")
        dst = os.path.join(dirpath, name + ".webp")
        maxside = 500 if "logos_marcas" in rel else 1000
        im = Image.open(src)
        im = ImageOps.exif_transpose(im)
        im = im.convert("RGBA") if im.mode in ("P", "LA", "RGBA") else im.convert("RGB")
        im.thumbnail((maxside, maxside), Image.LANCZOS)
        im.save(dst, "WEBP", quality=80, method=6)
        before += os.path.getsize(src)
        after += os.path.getsize(dst)
        manifest[rel] = rel[: -len(ext)] + ".webp"
        if "logos_marcas" not in rel and "marca" not in rel.split("/") and max(im.size) > SMALL_SIDE:
            im.thumbnail((SMALL_SIDE, SMALL_SIDE), Image.LANCZOS)
            im.save(os.path.join(dirpath, name + "-480.webp"), "WEBP", quality=78, method=6)
            small[manifest[rel]] = rel[: -len(ext)] + "-480.webp"

with open(os.path.join(root, "image-manifest.js"), "w", encoding="utf-8") as fh:
    fh.write("// Generado automáticamente: versión WebP optimizada de cada imagen de multimedia/.\n")
    fh.write("// Si agregas fotos nuevas, ejecuta: python herramientas/optimizar-imagenes.py .\n")
    fh.write("const IMAGE_WEBP = " + json.dumps(manifest, ensure_ascii=False, indent=2) + ";\n")
    fh.write("// Versión pequeña (480 px) de cada WebP, para tarjetas y miniaturas.\n")
    fh.write("const IMAGE_SMALL = " + json.dumps(small, ensure_ascii=False, indent=2) + ";\n")
print(len(manifest), "images,", len(small), "small,", round(before / 1e6, 1), "MB ->", round(after / 1e6, 1), "MB")
