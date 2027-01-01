/* Portada: cambia de categoría con un barrido de color y capas a distinta velocidad. */
(() => {
  const raiz = document.getElementById("portada");
  if (!raiz) return;
  const slides = [...raiz.querySelectorAll(".pt-slide")];
  const quieto = matchMedia("(prefers-reduced-motion: reduce)");
  const tabs = raiz.querySelector(".pt-tabs");
  const enlace = raiz.querySelector(".pt-producto");
  const nombre = raiz.querySelector(".pt-nombre");
  const precio = raiz.querySelector(".pt-precio");
  const pausa = raiz.querySelector("[data-pausa]");
  const catalogo = new Map();
  let actual = 0;
  let ocupado = false;
  let auto = !quieto.matches;
  let visible = true;

  const botones = slides.map((slide, i) => {
    const b = document.createElement("button");
    b.type = "button";
    // En celular, "Entrega inmediata" se acorta para que quepan todas.
    const { cat, corto } = slide.dataset;
    b.innerHTML = corto ? `<span class="pt-largo">${cat}</span><span class="pt-corto">${corto}</span>` : cat;
    b.addEventListener("click", () => elegir(i, i > actual ? 1 : -1));
    tabs.append(b);
    return b;
  });

  function cargar(slide) {
    return Promise.all(
      [...slide.querySelectorAll("img")].map((img) => {
        if (img.dataset.src) {
          img.src = img.dataset.src;
          delete img.dataset.src;
        }
        return img.decode().catch(() => {});
      }),
    );
  }

  function pintarFicha() {
    const slide = slides[actual];
    const p = catalogo.get(slide.dataset.id);
    enlace.href = `p/${slide.dataset.id}.html`;
    nombre.textContent = p ? p.name : slide.querySelector(".pt-heroe").alt;
    precio.textContent =
      p && Number(p.price) > 0 ? `$${Number(p.price).toLocaleString("es-CO")}` : "";
    botones.forEach((b, i) => b.setAttribute("aria-pressed", String(i === actual)));
  }

  function pintarPausa() {
    raiz.classList.toggle("pt-quieta", !auto);
    pausa.setAttribute("aria-label", auto ? "Pausar" : "Reproducir");
  }

  async function ir(i, dir) {
    if (ocupado || i === actual) return;
    ocupado = true;
    const sale = slides[actual];
    const entra = slides[i];
    await cargar(entra);
    actual = i;
    pintarFicha();
    entra.hidden = false;
    if (!quieto.matches) {
      sale.style.zIndex = 2;
      const ancho = raiz.clientWidth;
      const op = { duration: 970, easing: "cubic-bezier(.72,0,.18,1)", fill: "both" };
      const fin = dir > 0 ? "inset(0 100% 0 0)" : "inset(0 0 0 100%)";
      const anims = [sale.animate({ clipPath: ["inset(0 0 0 0)", fin] }, op)];
      sale.querySelectorAll(".pt-capa").forEach((c) =>
        anims.push(c.animate({ transform: ["none", `translateX(${-dir * 0.14 * ancho}px)`] }, op)),
      );
      entrada(entra, dir, 330, anims);
      await Promise.all(anims.map((a) => a.finished.catch(() => {})));
      anims.forEach((a) => a.cancel());
      sale.style.zIndex = "";
    }
    sale.hidden = true;
    ocupado = false;
  }

  function entrada(slide, dir, delay, anims) {
    slide.querySelectorAll(".pt-capa").forEach((c) =>
      anims.push(
        c.animate(
          { transform: [`translateX(${dir * c.dataset.f * raiz.clientWidth}px)`, "none"] },
          { duration: 900, delay, easing: "cubic-bezier(.22,.8,.3,1)", fill: "backwards" },
        ),
      ),
    );
  }

  function elegir(i, dir) {
    auto = false;
    pintarPausa();
    ir((i + slides.length) % slides.length, dir);
  }

  raiz.querySelectorAll("[data-ir]").forEach((b) =>
    b.addEventListener("click", () => elegir(actual + Number(b.dataset.ir), Number(b.dataset.ir))),
  );
  pausa.addEventListener("click", () => {
    auto = !auto;
    pintarPausa();
  });

  let inicio = null;
  raiz.addEventListener("pointerdown", (e) => (inicio = [e.clientX, e.clientY]));
  addEventListener("pointerup", (e) => {
    if (!inicio) return;
    const dx = e.clientX - inicio[0];
    const dy = e.clientY - inicio[1];
    inicio = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) elegir(actual + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  });
  raiz.addEventListener("dragstart", (e) => e.preventDefault());

  new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.4 }).observe(raiz);
  setInterval(() => {
    if (auto && visible && !document.hidden && !raiz.contains(document.activeElement))
      ir((actual + 1) % slides.length, 1);
  }, 5000);

  // Nombres y precios salen del catálogo, para que nunca queden viejos.
  fetch("catalog.json")
    .then((r) => r.json())
    .then((d) => {
      Object.values(d).flat().forEach((p) => p && p.id && catalogo.set(p.id, p));
      pintarFicha();
    })
    .catch(() => {});

  pintarFicha();
  pintarPausa();
  if (!quieto.matches) entrada(slides[0], 1, 0, []);
  cargar(slides[0]);
  addEventListener("load", () => slides.slice(1).forEach(cargar));
})();
