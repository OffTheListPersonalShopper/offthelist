"""Crea la versión .webp de cada jpg/png de multimedia/ y regenera image-manifest.js.

Uso (necesita Pillow: pip install pillow):
    python herramientas/optimizar-imagenes.py .
"""
import json, os, sys
from PIL import Image, ImageOps

root = sys.argv[1]
media = os.path.join(root, "multimedia")
manifest = {}
before = after = 0
for dirpath, _, files in os.walk(media):
    for f in files:
        name, ext = os.path.splitext(f)
        if ext.lower() not in (".jpg", ".jpeg", ".png") or f == "logo.jpg":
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

with open(os.path.join(root, "image-manifest.js"), "w", encoding="utf-8") as fh:
    fh.write("// Generado automáticamente: versión WebP optimizada de cada imagen de multimedia/.\n")
    fh.write("// Si agregas fotos nuevas, ejecuta: python herramientas/optimizar-imagenes.py .\n")
    fh.write("const IMAGE_WEBP = " + json.dumps(manifest, ensure_ascii=False, indent=2) + ";\n")
print(len(manifest), "images", round(before / 1e6, 1), "MB ->", round(after / 1e6, 1), "MB")
