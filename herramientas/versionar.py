"""Pone una versión (?v=...) a styles.css y a los .js en todas las páginas.

La versión es un resumen del contenido del archivo: solo cambia cuando el
archivo cambia, así los navegadores descargan la versión nueva justo
después de una actualización y siguen usando su copia mientras no cambie.

Uso, desde la carpeta del sitio, antes de subir cambios:
    python herramientas/versionar.py
"""

import glob
import hashlib
import os
import re
import sys

ARCHIVOS = ["styles.css", "portada.css", "portada.js", "image-manifest.js", "products.js", "cart.js", "cookies.js", "analytics.js", "anuncio.js", "favoritos.js", "encargos.js"]


def version(path):
    with open(path, "rb") as f:
        return hashlib.sha1(f.read()).hexdigest()[:8]


def main():
    os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    versiones = {nombre: version(nombre) for nombre in ARCHIVOS}
    cambiadas = 0
    for pagina in sorted(glob.glob("*.html")):
        with open(pagina, encoding="utf-8") as f:
            texto = f.read()
        nuevo = texto
        for nombre, v in versiones.items():
            patron = r'((?:href|src)=")' + re.escape(nombre) + r'(?:\?v=[0-9a-f]+)?(")'
            nuevo = re.sub(patron, r"\g<1>" + nombre + "?v=" + v + r"\g<2>", nuevo)
        if nuevo != texto:
            with open(pagina, "w", encoding="utf-8", newline="") as f:
                f.write(nuevo)
            cambiadas += 1
            print("actualizada:", pagina)
    print(f"{cambiadas} página(s) actualizada(s).")


if __name__ == "__main__":
    sys.exit(main())
