/*
  Fuente de datos: Google Apps Script (Web App) que expone
  un endpoint doGet() con el catálogo en JSON, leído en vivo
  directamente de las pestañas del Sheet (sin el caché lento
  de "Publicar en la web").

  Formato de cada producto:
  id,name,desc,price,img,category,stock,sizes,active,original_price

  Categorías disponibles:
  ropa, calzado, accesorios, belleza, perfumes, vitaminas,
  entrega-inmediata, promociones

  Para que un producto aparezca en más de una categoría,
  sepáralas con coma:
  ropa,promociones

  Columnas opcionales nuevas (si el Sheet las tiene):
  - "etiqueta": texto corto que sale sobre la foto, por ejemplo
    Nuevo, Últimas unidades, Oferta, Más vendido.
  - "imagenes": fotos extra del producto separadas por coma; en la
    ficha se pasan con el dedo.
  - "marca": la marca, para el filtro. Si no está, se adivina por el
    nombre (Stanley, Nature's Bounty, Victoria's Secret…).

  Anuncios de la franja superior: una fila con category "anuncio" y el
  mensaje en la columna "name" (active "no" la oculta).

  Columna opcional "original_price": si la pones y es mayor al
  precio actual ("price"), el producto se agrega automáticamente
  también a "promociones" (sin escribirlo a mano) y se muestra el
  precio tachado en la tarjeta.
*/

const SHEET_JSON_URL =
  "https://script.google.com/macros/s/AKfycbz9hPjxGMUzHAgSNQo_PgwNnXthxFDckcdfpg9b9KZrLEDlrWI9_UfypsqW4PA8lW-7BA/exec";
let PRODUCTS = {
  ropa: [],
  calzado: [],
  accesorios: [],
  belleza: [],
  vitaminas: [],
  perfumes: [],
  "entrega-inmediata": [],
  promociones: [],
};

// Índice global id -> producto, usado para el modal de "ver en grande"
// y para poder compartir/abrir un producto sin importar la categoría
// desde la que se compartió.
let PRODUCT_INDEX = {};

let currentSearch = "";
let currentSort = "default";
let currentBrand = "";
let currentPrice = "";
let currentGender = "";

// Cuántos productos se muestran antes del botón "Ver más" (menos scroll).
const PAGE_SIZE = 12;
let visibleLimit = PAGE_SIZE;
let lastListKey = "";

// Usados al pintar tarjetas (se declaran arriba porque el catálogo
// guardado puede pintarse antes de que termine de cargar este archivo).
const RECENT_KEY = "otl_recent";
let FIRST_SEEN = {};
const NEW_DAYS = 7;
// Texto del selector: "talla" solo cuando de verdad son tallas.
function sizePrompt(product) {
  if (product.hasSizePricing) return "Selecciona una opción";
  const clothing = product.sizes.some((size) => /^(US\s?\d|XXS|XS|S|M|L|XL|XXL)/.test(size) && !/\d\s?(ml|oz|g)\b/i.test(size));
  return clothing ? "Selecciona talla" : "Selecciona presentación";
}

// Con una sola presentación no hay nada que elegir: se muestra como
// texto y queda puesta para el carrito.
function singleSize(product, attributes) {
  const size = escapeHtml(product.sizes[0]);
  return `<p class="size-single">${size}</p><input type="hidden" ${attributes} value="${size}">`;
}

// Falta elegir talla: lo decimos y llevamos a la clienta al selector.
function askForSize(product, select) {
  showSgToast(`${sizePrompt(product)} para agregarlo`);
  select.focus();
}

const SIZE_GUIDE_LINK =
  '<button type="button" class="size-guide-link" onclick="openSizeGuide()">¿Cuál es mi talla?</button>';


const FILAS_ESPECIALES = ["anuncio", "testimonio", "agenda"];

// Testimonios de clientas (filas del Sheet con categoría "testimonio").
let SHEET_TESTIMONIALS = [];

// Agenda abierta con fecha de cierre (fila del Sheet con categoría "agenda").
let SHEET_AGENDA = null;

// Rangos del filtro de precio (en pesos).
const PRICE_RANGES = [
  ["", "Cualquier precio", 0, Infinity],
  ["0-50", "Hasta $50.000", 0, 50000],
  ["50-100", "$50.000 a $100.000", 50000, 100000],
  ["100-200", "$100.000 a $200.000", 100000, 200000],
  ["200+", "Más de $200.000", 200000, Infinity],
];
let catalogStatus = "loading"; // "loading" | "ok" | "error"
let hasLoadedOnce = false;
let deepLinkHandled = false;

const DEMO_PRODUCTS = [
  {
    id: "ropa-001",
    name: "Prenda original",
    desc: "Agrega tus productos desde Google Sheets.",
    price: 0,
    img: "",
    category: "ropa",
    stock: true,
    sizes: ["S", "M", "L"],
  },
  {
    id: "inmediata-001",
    name: "Producto disponible",
    desc: "Producto listo para entrega inmediata.",
    price: 0,
    img: "",
    category: "entrega-inmediata",
    stock: true,
    sizes: [],
  },
  {
    id: "promo-001",
    name: "Oferta especial",
    desc: "Agrega aquí los productos que estén en promoción.",
    price: 0,
    img: "",
    category: "promociones",
    stock: true,
    sizes: [],
  },
];

function formatCOP(value) {
  const rounded = Math.round(Number(value) || 0);
  return `$${rounded.toLocaleString("es-CO")}`;
}

// Cambia una foto de multimedia/ por su versión WebP liviana (ver
// image-manifest.js). Si la foto no tiene versión WebP, por ejemplo
// una recién agregada al Sheet, se usa la original tal cual.
function optimizedImg(path) {
  const value = String(path || "").trim();
  if (!value || typeof IMAGE_WEBP === "undefined") return value;
  let key = value.replace(/^\.?\//, "");
  try {
    key = decodeURI(key);
  } catch (error) {
    // Ruta con "%" suelto: se deja como está.
  }
  return IMAGE_WEBP[key] || value;
}

// Foto pequeña (480 px) para tarjetas: el celular descarga menos.
function smallImg(src) {
  return (typeof IMAGE_SMALL !== "undefined" && IMAGE_SMALL[src]) || src;
}
// srcset para tarjetas: el navegador elige la foto pequeña o la grande
// según el ancho en pantalla.
const CARD_SIZES = "(max-width: 560px) 48vw, (max-width: 1000px) 31vw, 280px";
function cardSrcset(src, sizes = CARD_SIZES) {
  const small = typeof IMAGE_SMALL !== "undefined" && IMAGE_SMALL[src];
  return small ? ` srcset="${escapeHtml(small)} 480w, ${escapeHtml(src)} 1000w" sizes="${sizes}"` : "";
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Marcas conocidas para el filtro cuando el Sheet no trae "marca".
const KNOWN_BRANDS = [
  "Victoria's Secret", "Nature's Bounty", "Nature Made", "Natural Vitality", "Summer's Eve",
  "Youtheory", "NeoCell", "Natrol", "Stanley", "Kirkland", "Vaseline", "Carmex", "Medicube",
  "Listerine", "Lattafa", "Afnan", "Armaf", "Dove", "EOS", "e.l.f.", "Nair", "PINK",
  "O Positiv", "Candy Baby", "Bath & Body Works", "Sol de Janeiro", "Olay", "CeraVe",
  "Guess", "Karl Lagerfeld", "Calvin Klein", "Michael Kors", "Tommy Hilfiger", "Steve Madden",
];

function normalizeBrandText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’`´]/g, "'")
    .toLowerCase();
}

function guessBrand(product) {
  const explicit = String(product.marca || product.brand || "").trim();
  if (explicit) return explicit;
  const name = normalizeBrandText(product.name);
  const found = KNOWN_BRANDS.find((brand) => {
    const key = normalizeBrandText(brand);
    return new RegExp(`(^|[^a-z])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(name);
  });
  return found || "";
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

// Mensajes de la franja de anuncios que vienen del Sheet.
let SHEET_ANNOUNCEMENTS = [];

function addProduct(product) {
  const categories = String(product.category || "")
    .toLowerCase()
    .split(",")
    .map((category) => category.trim())
    .filter(Boolean);

  const originalPrice = Number(product.original_price) || 0;

  // Tallas / presentaciones. Si cada opción trae "nombre:precio"
  // (ej. "1 unidad:8000, caja x 6:45800, caja x 28:109000"), el
  // producto tiene precio por presentación y el precio cambia según
  // lo que el cliente elija en el selector. Si las opciones no traen
  // ":" (ej. tallas de ropa "S, M, L"), se sigue usando el precio
  // único de la columna "price" para todas.
  const sizesRaw = product.sizes
    ? String(product.sizes)
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];

  const hasSizePricing =
    sizesRaw.length > 0 && sizesRaw.every((entry) => entry.includes(":"));

  const sizePrices = {};
  if (hasSizePricing) {
    sizesRaw.forEach((entry) => {
      const separatorIndex = entry.indexOf(":");
      const label = entry.slice(0, separatorIndex).trim();
      const rawPrice = entry.slice(separatorIndex + 1).trim();
      sizePrices[label] = Number(rawPrice.replace(/[^\d.-]/g, "")) || 0;
    });
  }

  const sizes = hasSizePricing
    ? sizesRaw.map((entry) => entry.slice(0, entry.indexOf(":")).trim())
    : sizesRaw;

  const price = hasSizePricing
    ? Math.min(...Object.values(sizePrices))
    : Number(product.price) || 0;

  const onSale = originalPrice > price;

  const mainImg = optimizedImg(product.img);
  const extraImgs = splitList(product.imagenes || product.images || product.fotos)
    .map(optimizedImg)
    .filter((src) => src && src !== mainImg);
  const tag = String(product.etiqueta || product.badge || "").trim();
  const discount = onSale ? Math.round((1 - price / originalPrice) * 100) : 0;

  // Dama / Unisex / Hombre: columna "genero" o, si no está, lo que diga
  // el nombre o la descripción.
  const genderText = String(product.genero || product.gender || "").trim().toLowerCase()
    || `${product.name} ${product.desc}`.toLowerCase();
  const gender = /\bunisex\b/.test(genderText)
    ? "Unisex"
    : /\b(dama|mujer|mujeres)\b/.test(genderText)
      ? "Dama"
      : /\b(hombre|caballero|hombres)\b/.test(genderText)
        ? "Hombre"
        : "";
  const yes = (value) => /^(si|sí|yes|x|1|true)$/i.test(String(value || "").trim());

  const item = {
    id: String(product.id),
    gender,
    // "Desde $…": precio por presentación, columna "desde" = si, o calzado
    // (el precio puede cambiar según la talla o el modelo).
    priceFrom: hasSizePricing || yes(product.desde) || categories.includes("calzado"),
    usSizes: sizes.some((size) => /^US\s?\d/i.test(size)),
    // Columna opcional "entrega" para cambiar el tiempo de llegada.
    delivery: String(product.entrega || "").trim(),
    brand: guessBrand(product),
    badge: tag || (discount >= 5 ? `-${discount}%` : ""),
    gallery: mainImg ? [mainImg, ...extraImgs] : extraImgs,
    name: product.name || "Producto Off the List",
    desc: product.desc || "",
    price,
    hasSizePricing,
    sizePrices,
    originalPrice: onSale ? originalPrice : 0,
    img: optimizedImg(product.img),
    stock: String(product.stock || "").toLowerCase() !== "no",
    sizes,
    // Variantes tipo color/olor/sabor. Formato en el Sheet:
    // "Vainilla|https://imagen1.jpg, Flor de cerezo|https://imagen2.jpg"
    // La imagen es opcional: "Vainilla, Flor de cerezo" también funciona
    // y se muestra como una pastilla de texto en vez de una foto.
    variants: product.variants
      ? String(product.variants)
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
          .map((entry) => {
            const [name, img] = entry.split("|").map((part) => part.trim());
            return { name, img: optimizedImg(img) };
          })
      : [],
  };

  // Si el producto trae "original_price" mayor al precio actual, se
  // considera en oferta y se agrega también a "promociones" sin
  // necesidad de escribirlo manualmente en la columna "category".
  if (onSale && !categories.includes("promociones")) {
    categories.push("promociones");
  }

  categories.forEach((category) => {
    if (!PRODUCTS[category]) return;
    const entry = { ...item, category };
    PRODUCTS[category].push(entry);
    // Guardamos la primera aparición de este id en el índice global.
    if (!PRODUCT_INDEX[item.id]) {
      PRODUCT_INDEX[item.id] = entry;
    }
  });
}

// Copia del último catálogo guardada en el navegador, para mostrar los
// productos al instante en la siguiente visita mientras se trae la
// versión actualizada del Sheet.
const CATALOG_CACHE_KEY = "otl_catalog_v1";
const CATALOG_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 días

function emptyCatalog() {
  return {
    ropa: [],
    calzado: [],
    accesorios: [],
    belleza: [],
    vitaminas: [],
    perfumes: [],
    "entrega-inmediata": [],
    promociones: [],
  };
}

function buildCatalog(products) {
  PRODUCTS = emptyCatalog();
  PRODUCT_INDEX = {};
  SHEET_ANNOUNCEMENTS = products
    .filter(
      (row) =>
        String(row.category || "").trim().toLowerCase() === "anuncio" &&
        String(row.active).toLowerCase() !== "no" &&
        String(row.name || "").trim(),
    )
    .map((row) => String(row.name).trim());
  SHEET_AGENDA = products.find(
    (row) =>
      String(row.category || "").trim().toLowerCase() === "agenda" &&
      String(row.active).toLowerCase() !== "no",
  ) || null;
  updateAnnouncements();
  SHEET_TESTIMONIALS = products.filter(
    (row) =>
      String(row.category || "").trim().toLowerCase() === "testimonio" &&
      String(row.active).toLowerCase() !== "no" &&
      String(row.desc || "").trim(),
  );
  renderTestimonials();
  products.forEach((product) => {
    if (!product.id || !product.category) return;
    if (String(product.active).toLowerCase() === "no") return;
    // Anuncios, testimonios y agenda no son productos: fuera de la búsqueda.
    if (FILAS_ESPECIALES.includes(String(product.category).trim().toLowerCase())) return;

    addProduct(product);
  });
}

function saveCatalogCache(products) {
  try {
    localStorage.setItem(
      CATALOG_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), products }),
    );
  } catch (error) {
    // Sin espacio o almacenamiento bloqueado: la página sigue funcionando.
  }
}

function loadCatalogCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY));
    if (
      !cached ||
      !Array.isArray(cached.products) ||
      Date.now() - cached.savedAt > CATALOG_CACHE_MAX_AGE
    ) {
      return false;
    }
    buildCatalog(cached.products);
    catalogStatus = "ok";
    hasLoadedOnce = true;
    return true;
  } catch (error) {
    return false;
  }
}

async function loadProducts(options = {}) {
  const { silent = false } = options;
  const previousProducts = PRODUCTS;
  const previousIndex = PRODUCT_INDEX;

  // El catálogo actual (por ejemplo, el guardado en el navegador) se
  // sigue mostrando hasta que llegan los datos nuevos.
  if (
    !SHEET_JSON_URL.trim() ||
    SHEET_JSON_URL.includes("PON_AQUI_TU_ID_DE_IMPLEMENTACION")
  ) {
    buildCatalog(DEMO_PRODUCTS);
    catalogStatus = "ok";
    hasLoadedOnce = true;
    return;
  }

  try {
    // Se agrega un parámetro con la hora actual para evitar que el
    // navegador (o algún proxy) devuelva una copia vieja en caché.
    // El Web App de Apps Script consulta el Sheet en vivo en cada
    // solicitud, así que aquí no hay caché lento de Google de por medio.
    const cacheBustedUrl = `${SHEET_JSON_URL}?_=${Date.now()}`;
    const response = await fetch(cacheBustedUrl, { cache: "no-store" });

    if (!response.ok) {
      throw new Error("No se pudo cargar el catálogo.");
    }

    const data = await response.json();
    const products = Array.isArray(data.products) ? data.products : [];

    buildCatalog(products);
    saveCatalogCache(products);

    catalogStatus = "ok";
    return true;
  } catch (error) {
    console.error("Error cargando productos:", error);
    // Si ya habíamos cargado el catálogo antes (por ejemplo, en un
    // refresco automático que falló), no borramos lo que el usuario
    // ya estaba viendo: solo marcamos el error para el próximo render.
    // Si ya había productos (del caché o de una carga anterior), se
    // siguen mostrando en vez del mensaje de error.
    PRODUCTS = previousProducts;
    PRODUCT_INDEX = previousIndex;
    catalogStatus = Object.keys(previousIndex).length ? "ok" : "error";
    return false;
  } finally {
    hasLoadedOnce = true;
  }
}

function getCurrentProducts() {
  const category = document.body.dataset.category;
  let items = [...(PRODUCTS[category] || [])];

  if (currentSearch.trim()) {
    const search = currentSearch.toLowerCase();

    items = items.filter((product) =>
      `${product.name} ${product.desc}`.toLowerCase().includes(search),
    );
  }

  if (currentBrand) {
    items = items.filter((product) => product.brand === currentBrand);
  }

  if (currentGender) {
    items = items.filter((product) => product.gender === currentGender);
  }

  if (currentPrice) {
    const range = PRICE_RANGES.find(([key]) => key === currentPrice);
    if (range) {
      items = items.filter((product) => product.price >= range[2] && product.price < range[3]);
    }
  }

  if (currentSort === "price-asc") {
    items.sort((a, b) => a.price - b.price);
  }

  if (currentSort === "price-desc") {
    items.sort((a, b) => b.price - a.price);
  }

  return items;
}

// Dibuja los swatches de variante (color/olor/sabor) para la tarjeta
// ("card") o el modal ("modal"). Cada swatch guarda su nombre en
// data-variant-name y, si tiene foto, en data-variant-img.
function renderVariantSwatches(product, id, scope) {
  if (!product.variants.length) return "";

  const idAttr = `data-variant-for="${id}" data-variant-scope="${scope}"`;

  return `
    <div class="variant-swatches" ${idAttr} role="group" aria-label="Elige una opción de ${escapeHtml(product.name)}">
      ${product.variants
        .map((variant, index) => {
          const safeName = escapeHtml(variant.name);
          const style = variant.img
            ? `style="background-image:url('${escapeHtml(variant.img)}')"`
            : "";

          return `
            <button
              type="button"
              class="variant-swatch ${variant.img ? "has-img" : "text-only"} ${index === 0 ? "selected" : ""}"
              data-variant-name="${safeName}"
              data-variant-img="${escapeHtml(variant.img)}"
              title="${safeName}"
              aria-label="${safeName}"
              ${product.stock ? "" : "disabled"}
              onclick="event.stopPropagation(); selectVariant('${id}', '${scope}', this)"
              ${style}
            >
              ${variant.img ? "" : safeName.charAt(0)}
            </button>
          `;
        })
        .join("")}
      <span class="variant-selected-name" data-variant-label-for="${id}" data-variant-scope="${scope}">${escapeHtml(product.variants[0].name)}</span>
    </div>
  `;
}

// Marca el swatch elegido, actualiza el nombre visible y cambia la
// foto principal si esa variante trae imagen propia.
function selectVariant(id, scope, button) {
  const group = button.closest(`[data-variant-for="${CSS.escape(id)}"]`);
  if (!group) return;

  group
    .querySelectorAll(".variant-swatch")
    .forEach((swatch) => swatch.classList.remove("selected"));
  button.classList.add("selected");

  const label = document.querySelector(
    `[data-variant-label-for="${CSS.escape(id)}"][data-variant-scope="${scope}"]`,
  );
  if (label) label.textContent = button.dataset.variantName;

  const variantImg = button.dataset.variantImg;
  if (variantImg) {
    if (scope === "card") {
      const media = document.querySelector(
        `[data-media-for="${CSS.escape(id)}"] img`,
      );
      if (media) media.src = variantImg;
    } else {
      showModalMainImage(variantImg);
    }
  }
}

function getSelectedVariant(id, scope) {
  const group = document.querySelector(
    `[data-variant-for="${CSS.escape(id)}"][data-variant-scope="${scope}"]`,
  );
  if (!group) return null;

  const selected = group.querySelector(".variant-swatch.selected");
  if (!selected) return null;

  return {
    name: selected.dataset.variantName,
    img: selected.dataset.variantImg || "",
  };
}

function renderProductCount(count) {
  const countElement = document.getElementById("productCount");
  if (!countElement) return;

  if (!count) {
    countElement.textContent = "";
    return;
  }

  countElement.textContent = count === 1 ? "1 producto" : `${count} productos`;
}

// Ícono de compartir (flecha hacia arriba saliendo de una caja),
// el mismo estilo usado en la referencia que compartiste.
const SHARE_ICON_SVG = `
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 16V4"></path>
    <path d="M7 9l5-5 5 5"></path>
    <path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"></path>
  </svg>
`;

// Datos estructurados (schema.org) con los productos de la categoría,
// para que Google pueda mostrarlos con precio en los resultados.
function updateStructuredData() {
  const category = document.body.dataset.category;
  const items = (PRODUCTS[category] || []).slice(0, 60);
  let tag = document.getElementById("productsJsonLd");

  if (!items.length) {
    tag?.remove();
    return;
  }

  const pageUrl = window.location.href.split(/[?#]/)[0];
  const data = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: items.map((product, index) => {
      const entry = {
        "@type": "Product",
        name: product.name,
        url: `${pageUrl}?producto=${encodeURIComponent(product.id)}`,
        offers: {
          "@type": "Offer",
          price: product.price,
          priceCurrency: "COP",
          availability: product.stock
            ? "https://schema.org/InStock"
            : "https://schema.org/OutOfStock",
        },
      };
      if (product.desc) entry.description = product.desc;
      if (product.img) entry.image = new URL(product.img, pageUrl).href;
      return { "@type": "ListItem", position: index + 1, item: entry };
    }),
  };

  if (!tag) {
    tag = document.createElement("script");
    tag.type = "application/ld+json";
    tag.id = "productsJsonLd";
    document.head.appendChild(tag);
  }
  tag.textContent = JSON.stringify(data);
}

// Portada: carrusel con productos de entrega inmediata disponibles.
// Cada tarjeta abre el producto en su página de categoría.
function renderHomeHighlights() {
  const track = document.getElementById("homeHighlights");
  if (!track || !hasLoadedOnce) return;

  const items = (PRODUCTS["entrega-inmediata"] || [])
    .filter((product) => product.stock)
    .slice(0, 10);
  const section = track.closest("section");

  if (!items.length) {
    if (section) section.hidden = true;
    return;
  }
  if (section) section.hidden = false;

  track.innerHTML = items
    .map((product) => compactProductCard(product, "entrega-inmediata"))
    .join("");
}

function compactProductCard(product, category) {
  const name = escapeHtml(product.name);
  const image = product.img
    ? `<img src="${escapeHtml(product.img)}"${cardSrcset(product.img, "(max-width: 560px) 62vw, 240px")} alt="" loading="lazy" decoding="async">`
    : `<span class="initial">${name.charAt(0)}</span>`;
  const oldPrice = product.originalPrice
    ? `<span class="price-original">${formatCOP(product.originalPrice)}</span>`
    : "";
  const soldOut = product.stock ? "" : `<span class="stock-badge">Agotado</span>`;
  return `
    <a class="highlight-card" href="${encodeURIComponent(category)}.html?producto=${encodeURIComponent(product.id)}">
      <div class="product-media">${image}${renderBadge(product)}${soldOut}</div>
      <div class="highlight-body">
        <h3>${name}</h3>
        <p class="price-wrap">${oldPrice}<span class="price">${product.priceFrom ? "Desde " : ""}${formatCOP(product.price)}</span></p>
      </div>
    </a>
  `;
}

// Quita tildes y mayúsculas para que "vitamina" encuentre "Vitamína".
function normalizeSearch(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

// Portada: buscador en todas las categorías a la vez.
function renderSiteSearch() {
  const input = document.getElementById("siteSearch");
  const results = document.getElementById("siteSearchResults");
  const status = document.getElementById("siteSearchStatus");
  if (!input || !results || !status) return;

  const words = normalizeSearch(input.value).split(/\s+/).filter(Boolean);
  if (!words.length) {
    results.hidden = true;
    results.innerHTML = "";
    status.textContent = "";
    return;
  }
  if (!hasLoadedOnce) {
    status.textContent = "Cargando el catálogo…";
    return;
  }

  const seen = new Set();
  const matches = [];
  Object.entries(PRODUCTS).forEach(([category, items]) => {
    items.forEach((product) => {
      if (seen.has(product.id)) return;
      const text = normalizeSearch(`${product.name} ${product.desc}`);
      if (words.every((word) => text.includes(word))) {
        seen.add(product.id);
        matches.push({ product, category });
      }
    });
  });
  // Primero lo disponible.
  matches.sort((a, b) => Number(b.product.stock) - Number(a.product.stock));

  results.hidden = !matches.length;
  results.innerHTML = matches
    .slice(0, 12)
    .map(({ product, category }) => compactProductCard(product, category))
    .join("");

  const term = input.value.trim();
  if (!matches.length) trackSearchMiss(term);
  status.innerHTML = matches.length
    ? `${matches.length === 1 ? "1 producto encontrado" : `${matches.length} productos encontrados`}${matches.length > 12 ? " (mostrando 12)" : ""}`
    : `No lo tenemos en el catálogo, pero lo podemos conseguir.
       <a href="encargos.html?q=${encodeURIComponent(term)}">Pídelo por encargo</a>`;
}

function setupSiteSearch() {
  const input = document.getElementById("siteSearch");
  if (!input) return;
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(renderSiteSearch, 150);
  });
}
document.addEventListener("DOMContentLoaded", setupSiteSearch);

function renderProducts() {
  renderHomeHighlights();
  renderRecentlyViewed();
  renderSiteSearch();
  const grid = document.getElementById("productGrid");

  if (!grid) return;

  if (!hasLoadedOnce) {
    grid.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
          <article class="product-card skeleton-card" aria-hidden="true">
            <div class="product-media skeleton-block"></div>
            <div class="product-body">
              <div class="skeleton-line skeleton-line-title"></div>
              <div class="skeleton-line skeleton-line-text"></div>
            </div>
          </article>
        `,
      )
      .join("");
    renderProductCount(0);
    return;
  }

  if (catalogStatus === "error") {
    grid.innerHTML = `
      <div class="empty-message">
        <h3>No pudimos cargar el catálogo</h3>
        <p>
          Ocurrió un problema al conectar con nuestro catálogo. Verifica tu
          conexión e inténtalo de nuevo.
        </p>
        <button
          type="button"
          class="btn btn-outline"
          onclick="refreshProductsNow()"
        >
          Reintentar
        </button>
      </div>
    `;
    renderProductCount(0);
    return;
  }

  renderFilters();
  const products = getCurrentProducts();

  if (!products.length && (currentBrand || currentPrice || currentGender) && !currentSearch.trim()) {
    grid.innerHTML = `
      <div class="empty-message">
        <h3>Sin resultados con esos filtros</h3>
        <p>Prueba con otra marca u otro rango de precio.</p>
        <button type="button" class="btn btn-outline" onclick="clearCatalogFilters()">Quitar filtros</button>
      </div>
    `;
    renderProductCount(0);
    return;
  }

  if (!products.length && currentSearch.trim()) {
    const term = currentSearch.trim();
    trackSearchMiss(term);
    grid.innerHTML = `
      <div class="empty-message">
        <h3>No encontramos "${escapeHtml(term)}"</h3>
        <p>No está en esta sección, pero lo podemos conseguir en Estados Unidos.</p>
        <a class="btn btn-primary" href="encargos.html?q=${encodeURIComponent(term)}">Pídelo por encargo</a>
      </div>
    `;
    renderProductCount(0);
    return;
  }

  if (!products.length) {
    grid.innerHTML = `
      <div class="empty-message">
        <h3>Próximamente</h3>
        <p>Aún no tenemos productos disponibles en esta categoría.</p>
      </div>
    `;
    renderProductCount(0);
    return;
  }

  renderProductCount(products.length);
  updateStructuredData();

  // Si cambió la búsqueda, el orden o un filtro, se vuelve a la primera página.
  const listKey = JSON.stringify([currentSearch, currentSort, currentBrand, currentPrice, currentGender]);
  if (listKey !== lastListKey) {
    lastListKey = listKey;
    visibleLimit = PAGE_SIZE;
  }
  // Un producto abierto por enlace (?producto=) debe quedar visible.
  const linkedId = new URLSearchParams(location.search).get("producto");
  const linkedIndex = linkedId ? products.findIndex((p) => p.id === linkedId) : -1;
  if (linkedIndex >= visibleLimit) visibleLimit = linkedIndex + 1;
  const remaining = products.length - visibleLimit;

  grid.innerHTML = products
    .slice(0, visibleLimit)
    .map((product, index) => {
      const id = escapeHtml(product.id);
      const name = escapeHtml(product.name);
      const desc = escapeHtml(product.desc);

      const image = product.img
        ? `<img src="${escapeHtml(product.img)}"${cardSrcset(product.img)} alt="${name}" ${index < 2 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
        : `<span class="initial">${name.charAt(0)}</span>`;

      const sizePlaceholder = sizePrompt(product);

      const sizeSelect = product.sizes.length === 1
        ? singleSize(product, `data-size-for="${id}"`)
        : product.sizes.length
        ? `
          <select
            class="size-select"
            data-size-for="${id}"
            aria-label="${escapeHtml(sizePlaceholder)} de ${name}"
            ${product.stock ? "" : "disabled"}
            ${product.hasSizePricing ? `onchange="updateSizePrice('${id}', 'card', this.value)"` : ""}
          >
            ${product.stock ? `<option value="">${escapeHtml(sizePlaceholder)}</option>` : ""}
            ${product.sizes
              .map(
                (size, index) =>
                  `<option value="${escapeHtml(size)}" ${!product.stock && index === 0 ? "selected" : ""}>${escapeHtml(size)}</option>`,
              )
              .join("")}
          </select>
          ${product.usSizes ? SIZE_GUIDE_LINK : ""}
        `
        : "";

      const variantSwatches = renderVariantSwatches(product, id, "card");

      return `
        <article class="product-card" data-product-id="${id}">
          <div
            class="product-media sg-clickable-media"
            data-media-for="${id}"
            onclick="openProductModal('${id}')"
          >
            <button
              type="button"
              class="sg-share-btn"
              aria-label="Compartir ${name}"
              onclick="event.stopPropagation(); shareProduct('${id}')"
            >
              ${SHARE_ICON_SVG}
            </button>
            ${renderWishButton(product)}
            ${image}
            ${renderBadge(product)}
            ${product.stock ? "" : '<span class="stock-badge">Agotado</span>'}
          </div>

          <div class="product-body">
            <h3 class="product-name"><button type="button" class="product-name-btn" onclick="openProductModal('${id}')">${name}</button></h3>
            <p class="desc">${desc}</p>
            ${variantSwatches}
            ${sizeSelect}

            <div class="product-foot">
              <span class="price-wrap">
                ${
                  product.originalPrice
                    ? `<span class="price-original">${formatCOP(product.originalPrice)}</span>`
                    : ""
                }
                <span class="price" data-price-for="${id}" data-price-scope="card">${
                  product.priceFrom
                    ? `Desde ${formatCOP(product.price)}`
                    : formatCOP(product.price)
                }</span>
              </span>
              ${
                product.stock
                  ? `<button
                class="add-btn"
                data-id="${id}"
                aria-label="Agregar ${name} al carrito"
                onclick="event.stopPropagation(); addProductFromCard('${id}')"
              >
                Agregar
              </button>`
                  : `<button
                type="button"
                class="add-btn order-btn"
                aria-label="Pedir ${name} por encargo por WhatsApp"
                onclick="event.stopPropagation(); requestSoldOutProduct('${id}')"
              >
                Pedir por encargo
              </button>`
              }
            </div>
          </div>
        </article>
      `;
    })
    .join("") +
    (remaining > 0
      ? `<div class="load-more"><button type="button" class="btn btn-outline" onclick="showMoreProducts()">${remaining === 1 ? "Ver 1 producto más" : `Ver ${Math.min(remaining, PAGE_SIZE)} productos más`}${remaining > PAGE_SIZE ? ` <span class="load-more-count">(quedan ${remaining})</span>` : ""}</button></div>`
      : "");
}

function showMoreProducts() {
  const firstNew = visibleLimit;
  visibleLimit += PAGE_SIZE;
  renderProducts();
  // Llevamos el foco al primer producto nuevo para quien usa teclado.
  document.querySelectorAll("#productGrid .product-card")[firstNew]?.querySelector(".product-name-btn")?.focus({ preventScroll: true });
}

function clearCatalogFilters() {
  currentBrand = "";
  currentPrice = "";
  currentGender = "";
  renderProducts();
}

// Etiqueta corta sobre la foto (Nuevo, Últimas unidades, -20%…).
function renderBadge(product) {
  const badge = product.badge || (isNewProduct(product.id) ? "Nuevo" : "");
  if (!badge || !product.stock) return "";
  product = { ...product, badge };
  const sale = /^-\d+%$/.test(product.badge) || /oferta/i.test(product.badge);
  return `<span class="product-badge${sale ? " is-sale" : ""}">${escapeHtml(product.badge)}</span>`;
}

// Botón de corazón para la lista de deseos (ver favoritos.js).
function renderWishButton(product, extraClass = "") {
  const saved = window.isInWishlist?.(product.id);
  return `<button type="button" class="wish-btn ${extraClass}" data-wish-id="${escapeHtml(product.id)}"
    aria-pressed="${saved ? "true" : "false"}" aria-label="Guardar ${escapeHtml(product.name)} en mi lista"
    onclick="event.stopPropagation(); toggleWishlist('${escapeHtml(product.id)}')">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.9 4 7.4 4c2 0 3.5 1.1 4.6 2.7C13.1 5.1 14.6 4 16.6 4c3.5 0 5.8 3.6 4.6 7.1-1.7 4.8-9.2 9.4-9.2 9.4z"/></svg>
  </button>`;
}

// Actualiza el precio visible (en la tarjeta o en el modal) cuando el
// cliente elige una presentación/talla que tiene su propio precio.
function updateSizePrice(id, scope, sizeValue) {
  const product = PRODUCT_INDEX[id];
  if (!product || !product.hasSizePricing) return;

  const priceElement =
    scope === "modal"
      ? document.getElementById("sgModalPrice")
      : document.querySelector(
          `[data-price-for="${CSS.escape(id)}"][data-price-scope="card"]`,
        );

  if (!priceElement) return;

  if (sizeValue && product.sizePrices[sizeValue] != null) {
    priceElement.textContent = formatCOP(product.sizePrices[sizeValue]);
  } else {
    priceElement.textContent = `Desde ${formatCOP(product.price)}`;
  }
}

// Para productos con precio por presentación, devuelve el precio de la
// opción elegida; si no aplica, devuelve el precio único del producto.
function resolveSelectedPrice(product, size) {
  if (!product) return 0;
  if (product.hasSizePricing && size && product.sizePrices[size] != null) {
    return product.sizePrices[size];
  }
  return product.price;
}

// En celular las tarjetas son compactas (sin talla ni colores a la
// vista): si el producto tiene opciones, el botón abre la ficha para
// elegirlas ahí.
function isCompactCatalog() {
  return window.matchMedia("(max-width: 560px)").matches;
}

function addProductFromCard(id) {
  const compactProduct = PRODUCT_INDEX[id];
  if (
    compactProduct &&
    isCompactCatalog() &&
    (compactProduct.sizes.length > 1 || compactProduct.variants.length > 1)
  ) {
    openProductModal(id);
    return;
  }

  const sizeElement = document.querySelector(
    `[data-size-for="${CSS.escape(id)}"]`,
  );

  const size = sizeElement ? sizeElement.value : "";

  if (sizeElement && !size) {
    askForSize(PRODUCT_INDEX[id], sizeElement);
    return;
  }

  const product = PRODUCT_INDEX[id];
  const variant = getSelectedVariant(id, "card");
  const price = resolveSelectedPrice(product, size);

  addToCart(
    id,
    size || null,
    variant ? variant.name : null,
    variant ? variant.img : null,
    price,
  );
}

async function refreshProductsNow() {
  const button = document.getElementById("refreshBtn");
  if (button) {
    button.disabled = true;
    button.textContent = "Actualizando...";
  }

  await loadProducts({ silent: true });
  renderProducts();

  if (typeof renderCart === "function") {
    renderCart();
  }

  if (button) {
    button.disabled = false;
    button.textContent = "Actualizar";
  }

  maybeOpenDeepLinkedProduct();
}

// Filtros por marca (pastillas) y por precio, debajo del buscador.
function renderFilters() {
  const grid = document.getElementById("productGrid");
  const category = document.body.dataset.category;
  if (!grid || !category || !hasLoadedOnce) return;

  const all = PRODUCTS[category] || [];
  const brands = [...new Set(all.map((product) => product.brand).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "es"),
  );
  const ranges = PRICE_RANGES.filter(
    ([key, , min, max]) => !key || all.some((product) => product.price >= min && product.price < max),
  );

  let wrap = document.getElementById("catalogFilters");
  if (all.length < 4 || (brands.length < 2 && ranges.length < 3)) {
    wrap?.remove();
    return;
  }
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "catalogFilters";
    wrap.className = "catalog-filters";
    const count = document.getElementById("productCount");
    (count || grid).before(wrap);
  }
  if (currentBrand && !brands.includes(currentBrand)) currentBrand = "";
  const genders = ["Dama", "Unisex", "Hombre"].filter((gender) =>
    all.some((product) => product.gender === gender),
  );
  if (currentGender && !genders.includes(currentGender)) currentGender = "";

  const signature = JSON.stringify([brands, ranges.map((r) => r[0]), genders, currentBrand, currentPrice, currentGender]);
  if (wrap.dataset.signature === signature) return;
  wrap.dataset.signature = signature;

  wrap.innerHTML = `
    ${
      genders.length >= 2
        ? `<div class="filter-chips filter-gender" role="group" aria-label="Filtrar por tipo">
        <button type="button" class="filter-chip" aria-pressed="${!currentGender}" data-gender="">Todos</button>
        ${genders
          .map(
            (gender) =>
              `<button type="button" class="filter-chip" aria-pressed="${gender === currentGender}" data-gender="${gender}">${gender}</button>`,
          )
          .join("")}
      </div>`
        : ""
    }
    ${
      brands.length >= 2
        ? `<div class="filter-chips" role="group" aria-label="Filtrar por marca">
        <button type="button" class="filter-chip" aria-pressed="${!currentBrand}" data-brand="">Todas</button>
        ${brands
          .map(
            (brand) =>
              `<button type="button" class="filter-chip" aria-pressed="${brand === currentBrand}" data-brand="${escapeHtml(brand)}">${escapeHtml(brand)}</button>`,
          )
          .join("")}
      </div>`
        : ""
    }
    ${
      ranges.length >= 3
        ? `<select class="filter-price" aria-label="Filtrar por precio">
        ${ranges
          .map(
            ([key, label]) =>
              `<option value="${key}" ${key === currentPrice ? "selected" : ""}>${label}</option>`,
          )
          .join("")}
      </select>`
        : ""
    }
  `;

  wrap.querySelectorAll("[data-brand]").forEach((button) =>
    button.addEventListener("click", () => {
      currentBrand = button.dataset.brand;
      renderProducts();
    }),
  );
  wrap.querySelectorAll("[data-gender]").forEach((button) =>
    button.addEventListener("click", () => {
      currentGender = button.dataset.gender;
      renderProducts();
    }),
  );
  wrap.querySelector(".filter-price")?.addEventListener("change", (event) => {
    currentPrice = event.target.value;
    renderProducts();
  });
}

function setupCatalog() {
  const searchInput = document.getElementById("searchInput");
  const sortSelect = document.getElementById("sortSelect");

  searchInput?.addEventListener("input", (event) => {
    currentSearch = event.target.value;
    renderProducts();
  });

  sortSelect?.addEventListener("change", (event) => {
    currentSort = event.target.value;
    renderProducts();
  });

  renderProducts();
}

/* ============================================================
   COMPARTIR PRODUCTO
   ============================================================ */

// Cada producto tiene su propia página (p/<id>.html, la crea GitHub
// Actions) con su foto, para que WhatsApp e Instagram muestren la
// imagen del producto al compartir el enlace.
function productPageUrl(id) {
  return new URL(`p/${encodeURIComponent(id)}.html`, document.baseURI).toString();
}

function buildProductShareUrl(id) {
  return productPageUrl(id);
}

function showSgToast(message) {
  let toast = document.getElementById("sgToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "sgToast";
    toast.className = "sg-toast";
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.remove("sg-toast-show");
  // Forzamos reflow para poder reiniciar la animación si ya estaba visible.
  void toast.offsetWidth;
  toast.classList.add("sg-toast-show");

  clearTimeout(showSgToast._timer);
  showSgToast._timer = setTimeout(() => {
    toast.classList.remove("sg-toast-show");
  }, 2200);
}

// Producto agotado: en vez de un botón muerto, abre WhatsApp para
// pedirlo por encargo (como personal shopper se puede volver a traer).
function requestSoldOutProduct(id) {
  const product = PRODUCT_INDEX[id];
  if (!product) return;
  const message =
    `Hola Off the List ✨ Me interesa "${product.name}", que aparece agotado. ` +
    `¿Me lo pueden conseguir por encargo?\n${productPageUrl(product.id)}`;
  window.trackEvent?.(`whatsapp/encargo/${product.id}`, `Encargo de agotado: ${product.name}`);
  window.open(
    `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`,
    "_blank",
    "noopener",
  );
}

async function shareProduct(id) {
  const product = PRODUCT_INDEX[id];
  if (!product) return;

  const url = buildProductShareUrl(id);
  const shareData = {
    title: `${product.name} | Off the List`,
    text: product.desc ? `${product.name} - ${product.desc}` : product.name,
    url,
  };

  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (error) {
      // Si el usuario cancela el share nativo, no hacemos nada más.
      if (error && error.name === "AbortError") return;
    }
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      showSgToast("Enlace copiado");
      return;
    } catch (error) {
      // Sigue al fallback de abajo.
    }
  }

  window.prompt("Copia el enlace del producto:", url);
}

/* ============================================================
   MODAL "VER EN GRANDE"
   ============================================================ */

function ensureProductModal() {
  let modal = document.getElementById("sgProductModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "sgProductModal";
  modal.className = "sg-modal-overlay";
  modal.innerHTML = `
    <div class="sg-modal" role="dialog" aria-modal="true" aria-labelledby="sgModalTitle">
      <button type="button" class="sg-modal-close" aria-label="Cerrar" onclick="closeProductModal()">✕</button>
      <div class="sg-modal-media">
        <button type="button" class="sg-share-btn sg-modal-share" id="sgModalShareBtn" aria-label="Compartir producto">
          ${SHARE_ICON_SVG}
        </button>
        <span id="sgModalWish"></span>
        <img id="sgModalImg" src="" alt="" />
        <div id="sgModalGallery" class="sg-gallery" hidden></div>
        <div id="sgModalDots" class="sg-gallery-dots" hidden></div>
        <span id="sgModalBadge"></span>
        <span id="sgModalStockBadge" class="stock-badge" hidden>Agotado</span>
      </div>
      <div class="sg-modal-body">
        <h3 id="sgModalTitle"></h3>
        <p id="sgModalDesc" class="desc"></p>
        <div id="sgModalVariantWrap"></div>
        <div id="sgModalSizeWrap"></div>
        <p id="sgModalDelivery" class="delivery-note"></p>
        <div class="product-foot">
          <span class="price-wrap">
            <span id="sgModalPriceOriginal" class="price-original" hidden></span>
            <span id="sgModalPrice" class="price"></span>
          </span>
          <button type="button" class="add-btn" id="sgModalAddBtn" data-id="">Agregar</button>
        </div>
      </div>
      <div class="sg-modal-related" id="sgModalRelated" hidden></div>
    </div>
  `;

  document.body.appendChild(modal);

  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeProductModal();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal.classList.contains("sg-modal-open")) {
      closeProductModal();
    }
  });

  return modal;
}

function openProductModal(id) {
  const product = PRODUCT_INDEX[id];
  if (!product) return;

  const modal = ensureProductModal();

  const img = document.getElementById("sgModalImg");
  const title = document.getElementById("sgModalTitle");
  const desc = document.getElementById("sgModalDesc");
  const priceEl = document.getElementById("sgModalPrice");
  const priceOriginalEl = document.getElementById("sgModalPriceOriginal");
  const stockBadge = document.getElementById("sgModalStockBadge");
  const sizeWrap = document.getElementById("sgModalSizeWrap");
  const addBtn = document.getElementById("sgModalAddBtn");
  const shareBtn = document.getElementById("sgModalShareBtn");

  if (product.img) {
    img.src = product.img;
    img.alt = product.name;
    img.style.display = "";
  } else {
    img.removeAttribute("src");
    img.style.display = "none";
  }

  renderModalGallery(product);
  document.getElementById("sgModalWish").innerHTML = renderWishButton(product, "wish-btn-modal");
  document.getElementById("sgModalBadge").innerHTML = renderBadge(product);

  title.textContent = product.name;
  desc.textContent = product.desc || "";

  if (product.originalPrice) {
    priceOriginalEl.hidden = false;
    priceOriginalEl.textContent = formatCOP(product.originalPrice);
  } else {
    priceOriginalEl.hidden = true;
  }
  priceEl.textContent = product.priceFrom
    ? `Desde ${formatCOP(product.price)}`
    : formatCOP(product.price);

  stockBadge.hidden = product.stock;

  const variantWrap = document.getElementById("sgModalVariantWrap");
  variantWrap.innerHTML = renderVariantSwatches(product, product.id, "modal");
  if (product.variants.length && product.variants[0].img) {
    img.src = product.variants[0].img;
    // La foto de la variante manda: se ocultan las fotos extra.
    if (product.gallery.length > 1) showModalMainImage(product.variants[0].img);
  }

  if (product.sizes.length === 1) {
    sizeWrap.innerHTML = singleSize(product, 'id="sgModalSizeSelect"');
  } else if (product.sizes.length) {
    const sizePlaceholder = sizePrompt(product);

    sizeWrap.innerHTML = `
      <select
        id="sgModalSizeSelect"
        class="size-select"
        aria-label="${escapeHtml(sizePlaceholder)} de ${escapeHtml(product.name)}"
        ${product.stock ? "" : "disabled"}
        ${product.hasSizePricing ? `onchange="updateSizePrice('${product.id}', 'modal', this.value)"` : ""}
      >
        ${product.stock ? `<option value="">${escapeHtml(sizePlaceholder)}</option>` : ""}
        ${product.sizes
          .map(
            (size, index) =>
              `<option value="${escapeHtml(size)}" ${!product.stock && index === 0 ? "selected" : ""}>${escapeHtml(size)}</option>`,
          )
          .join("")}
      </select>
      ${product.usSizes ? SIZE_GUIDE_LINK : ""}
    `;
  } else {
    sizeWrap.innerHTML = "";
  }

  addBtn.disabled = false;
  addBtn.classList.toggle("order-btn", !product.stock);
  addBtn.textContent = product.stock ? "Agregar" : "Pedir por encargo";
  addBtn.dataset.id = product.id;
  addBtn.onclick = product.stock
    ? () => addProductFromModal(product.id)
    : () => requestSoldOutProduct(product.id);

  shareBtn.onclick = () => shareProduct(product.id);
  const deliveryEl = document.getElementById("sgModalDelivery");
  if (deliveryEl) deliveryEl.textContent = deliveryText(product);
  document.getElementById("sgModalNotify")?.remove();
  if (!product.stock) {
    addBtn.closest(".product-foot").insertAdjacentHTML(
      "afterend",
      `<button type="button" id="sgModalNotify" class="notify-link" onclick="notifyWhenBack('${escapeHtml(product.id)}')">🔔 Avísame cuando vuelva a estar disponible</button>`,
    );
  }
  window.trackEvent?.(`producto/${product.id}`, `Producto visto: ${product.name}`);

  renderModalSuggestions(product);
  rememberViewed(product.id);
  modal.querySelector(".sg-modal").scrollTop = 0;

  modal.classList.add("sg-modal-open");
  document.body.classList.add("sg-modal-locked");

  // Reflejamos el producto abierto en la URL para poder compartirlo.
  const url = new URL(window.location.href);
  url.searchParams.set("producto", product.id);
  window.history.replaceState({}, "", url);
}

// Varias fotos: se pasan con el dedo (scroll-snap) y abajo hay puntos.
function renderModalGallery(product) {
  const img = document.getElementById("sgModalImg");
  const gallery = document.getElementById("sgModalGallery");
  const dots = document.getElementById("sgModalDots");
  if (!gallery || !dots) return;

  if (product.gallery.length < 2) {
    gallery.hidden = true;
    dots.hidden = true;
    gallery.innerHTML = "";
    dots.innerHTML = "";
    return;
  }

  img.style.display = "none";
  gallery.hidden = false;
  dots.hidden = false;
  gallery.setAttribute("aria-label", `Fotos de ${product.name}`);
  gallery.setAttribute("tabindex", "0");
  gallery.innerHTML = product.gallery
    .map(
      (src, index) =>
        `<img src="${escapeHtml(src)}" alt="${escapeHtml(product.name)}, foto ${index + 1} de ${product.gallery.length}" ${index ? 'loading="lazy"' : ""} decoding="async">`,
    )
    .join("");
  dots.innerHTML = product.gallery
    .map(
      (_, index) =>
        `<button type="button" aria-label="Ver foto ${index + 1}" ${index ? "" : 'aria-current="true"'}></button>`,
    )
    .join("");
  gallery.scrollLeft = 0;

  dots.querySelectorAll("button").forEach((dot, index) =>
    dot.addEventListener("click", () => {
      gallery.scrollTo({ left: gallery.clientWidth * index, behavior: "smooth" });
    }),
  );
  gallery.onscroll = () => {
    const current = Math.round(gallery.scrollLeft / Math.max(gallery.clientWidth, 1));
    dots.querySelectorAll("button").forEach((dot, index) => {
      if (index === current) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
  };
}

// Vuelve a la foto única (por ejemplo al elegir una variante con foto).
function showModalMainImage(src) {
  const img = document.getElementById("sgModalImg");
  document.getElementById("sgModalGallery").hidden = true;
  document.getElementById("sgModalDots").hidden = true;
  img.style.display = "";
  img.src = src;
}

// "También te puede gustar": hasta 4 productos disponibles de la misma
// categoría (la de la página, o la del producto en la portada).
function renderModalSuggestions(product) {
  const wrap = document.getElementById("sgModalRelated");
  if (!wrap) return;

  const pageCategory = document.body.dataset.category;
  const category = PRODUCTS[pageCategory]?.some((p) => p.id === product.id)
    ? pageCategory
    : product.category;
  const pool = (PRODUCTS[category] || []).filter((p) => p.id !== product.id && p.stock);
  const related = [
    ...pool.filter((p) => product.brand && p.brand === product.brand),
    ...pool.filter((p) => !product.brand || p.brand !== product.brand),
  ].slice(0, 4);

  if (!related.length) {
    wrap.hidden = true;
    wrap.innerHTML = "";
    return;
  }

  wrap.hidden = false;
  wrap.innerHTML = `
    <h4 class="sg-related-title">También te puede gustar</h4>
    <div class="sg-related-grid">
      ${related
        .map((p) => {
          const name = escapeHtml(p.name);
          const image = p.img
            ? `<img src="${escapeHtml(smallImg(p.img))}" alt="" loading="lazy" decoding="async">`
            : `<span class="initial">${name.charAt(0)}</span>`;
          return `
            <button type="button" class="sg-related-card" onclick="openProductModal('${escapeHtml(p.id)}')">
              <span class="product-media">${image}</span>
              <span class="sg-related-name">${name}</span>
              <span class="sg-related-price">${p.priceFrom ? "Desde " : ""}${formatCOP(p.price)}</span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function closeProductModal() {
  const modal = document.getElementById("sgProductModal");
  if (!modal) return;

  modal.classList.remove("sg-modal-open");
  document.body.classList.remove("sg-modal-locked");

  const url = new URL(window.location.href);
  url.searchParams.delete("producto");
  window.history.replaceState({}, "", url);
}

function addProductFromModal(id) {
  const sizeSelect = document.getElementById("sgModalSizeSelect");
  const size = sizeSelect ? sizeSelect.value : "";
  const product = PRODUCT_INDEX[id];

  if (sizeSelect && !size) {
    askForSize(product, sizeSelect);
    return;
  }

  const variant = getSelectedVariant(id, "modal");
  const price = resolveSelectedPrice(product, size);

  addToCart(
    id,
    size || null,
    variant ? variant.name : null,
    variant ? variant.img : null,
    price,
  );
  closeProductModal();
}

function maybeOpenDeepLinkedProduct() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("producto");
  if (!id || !PRODUCT_INDEX[id]) return;

  openProductModal(id);
  deepLinkHandled = true;
}

// Copia del catálogo publicada junto a la página (catalog.json, la
// actualiza GitHub Actions cada 30 minutos). Carga mucho más rápido que
// el Sheet y es la que ve Google.
let liveCatalogLoaded = false;

async function loadCatalogSnapshot() {
  const response = await fetch("catalog.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Sin copia del catálogo");
  const data = await response.json();
  if (!Array.isArray(data.products) || !data.products.length) {
    throw new Error("Copia del catálogo vacía");
  }
  // Si el Sheet ya respondió, sus datos son más nuevos: no se pisan.
  if (liveCatalogLoaded) return;
  buildCatalog(data.products);
  catalogStatus = "ok";
  hasLoadedOnce = true;
}

// La página arranca con lo primero que esté disponible: el catálogo
// guardado en el navegador, la copia publicada o el Sheet. La versión del
// Sheet siempre llega al final y reemplaza a las otras.
const hasCachedCatalog = loadCatalogCache();
const freshCatalog = loadProducts().then((ok) => {
  liveCatalogLoaded = ok;
});
const snapshotCatalog = hasCachedCatalog ? null : loadCatalogSnapshot();
window.PRODUCTS_READY = hasCachedCatalog
  ? Promise.resolve()
  : Promise.any([snapshotCatalog, freshCatalog]);

document.addEventListener("DOMContentLoaded", async () => {
  // Muestra el catálogo guardado o el skeleton de inmediato en vez de
  // esperar a que termine la primera carga.
  renderProducts();

  await window.PRODUCTS_READY;
  setupCatalog();
  maybeOpenDeepLinkedProduct();

  if (!liveCatalogLoaded) {
    await freshCatalog;
    renderProducts();
    if (typeof renderCart === "function") {
      renderCart();
    }
    if (!deepLinkHandled) {
      maybeOpenDeepLinkedProduct();
    }
  }
});

setInterval(async () => {
  if (document.hidden) return;

  await loadProducts({ silent: true });
  renderProducts();

  if (typeof renderCart === "function") {
    renderCart();
  }

  if (!deepLinkHandled) {
    maybeOpenDeepLinkedProduct();
  }
}, 45000);

// ---------- Guía de tallas (calzado en tallas US) ----------

const SIZE_GUIDE_ROWS = {
  // [US, largo del pie en cm, talla colombiana aproximada]
  Dama: [
    ["5", "22", "34"], ["5.5", "22.5", "34.5"], ["6", "23", "35"], ["6.5", "23.5", "35.5"],
    ["7", "24", "36"], ["7.5", "24.5", "37"], ["8", "25", "37.5"], ["8.5", "25.5", "38"],
    ["9", "26", "39"], ["9.5", "26.5", "39.5"], ["10", "27", "40"],
  ],
  "Unisex / hombre": [
    ["6", "24", "37"], ["6.5", "24.5", "37.5"], ["7", "25", "38"], ["7.5", "25.5", "39"],
    ["8", "26", "39.5"], ["8.5", "26.5", "40"], ["9", "27", "41"], ["9.5", "27.5", "41.5"],
    ["10", "28", "42"], ["10.5", "28.5", "42.5"], ["11", "29", "43"],
  ],
};

function openSizeGuide() {
  let dialog = document.getElementById("sizeGuide");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "sizeGuide";
    dialog.className = "size-guide";
    dialog.setAttribute("aria-labelledby", "sizeGuideTitle");
    dialog.innerHTML = `
      <div class="size-guide-head">
        <h3 id="sizeGuideTitle">¿Cuál es mi talla?</h3>
        <button type="button" class="cart-close" aria-label="Cerrar guía de tallas" onclick="this.closest('dialog').close()">×</button>
      </div>
      <p class="size-guide-tip">Mide tu pie de talón a punta en centímetros y busca ese largo en la tabla. Las tallas colombianas son aproximadas: si estás entre dos tallas, escríbenos y te asesoramos.</p>
      ${Object.entries(SIZE_GUIDE_ROWS)
        .map(
          ([title, rows]) => `
        <h4>${title}</h4>
        <div class="size-guide-table-wrap">
          <table class="size-guide-table">
            <thead><tr><th scope="col">US</th><th scope="col">Pie (cm)</th><th scope="col">Colombia</th></tr></thead>
            <tbody>${rows.map(([us, cm, col]) => `<tr><td>${us}</td><td>${cm}</td><td>${col}</td></tr>`).join("")}</tbody>
          </table>
        </div>`,
        )
        .join("")}
      <a class="btn btn-primary size-guide-help" target="_blank" rel="noopener" href="https://api.whatsapp.com/send?phone=16465381517&text=${encodeURIComponent("Hola Off the List ✨ ¿Me ayudas a elegir mi talla de calzado?")}">Pedir ayuda por WhatsApp</a>
    `;
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    document.body.appendChild(dialog);
  }
  dialog.showModal();
  window.trackEvent?.("tallas/abrir");
}

// ---------- Testimonios de clientas ----------
// En el Sheet: una fila con category "testimonio", name = nombre de la
// clienta (y ciudad si quiere), desc = lo que dijo, img = foto opcional
// (de la entrega o captura del mensaje). Solo se muestran si existen.
function renderTestimonials() {
  const section = document.getElementById("testimonios");
  if (!section) return;
  const list = section.querySelector(".testimonial-list");
  if (!SHEET_TESTIMONIALS.length) {
    section.hidden = true;
    return;
  }
  list.innerHTML = SHEET_TESTIMONIALS.map((row) => {
    const img = optimizedImg(row.img);
    return `
      <figure class="testimonial">
        ${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy" decoding="async">` : ""}
        <blockquote>${escapeHtml(row.desc)}</blockquote>
        <figcaption>${escapeHtml(row.name || "Clienta Off the List")}</figcaption>
      </figure>`;
  }).join("");
  section.hidden = false;
}


// ---------- "Avísame cuando vuelva" (productos agotados) ----------
function notifyWhenBack(id) {
  const product = PRODUCT_INDEX[id];
  if (!product) return;
  const message =
    `Hola Off the List ✨ Quiero que me avisen cuando vuelva a estar disponible "${product.name}".\n${productPageUrl(product.id)}`;
  window.trackEvent?.(`whatsapp/avisame/${product.id}`, `Avísame: ${product.name}`);
  window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
}

// ---------- Vistos recientemente ----------
function getRecentIds() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
  } catch (error) {
    return [];
  }
}
function rememberViewed(id) {
  try {
    const list = [id, ...getRecentIds().filter((x) => x !== id)].slice(0, 12);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (error) {
    // Almacenamiento bloqueado: no pasa nada.
  }
  renderRecentlyViewed();
}
function renderRecentlyViewed() {
  if (!hasLoadedOnce) return;
  let section = document.getElementById("recentlyViewed");
  const items = getRecentIds()
    .map((id) => PRODUCT_INDEX[id])
    .filter(Boolean)
    .slice(0, 10);
  if (items.length < 2) {
    if (section) section.hidden = true;
    return;
  }
  if (!section) {
    const anchor =
      document.querySelector("main > .highlights") || document.querySelector("main > .product-section");
    if (!anchor) return;
    section = document.createElement("section");
    section.id = "recentlyViewed";
    section.className = "recently-viewed";
    section.setAttribute("aria-labelledby", "recentTitle");
    section.innerHTML = `
      <div class="container">
        <div class="recent-head">
          <h2 id="recentTitle">Vistos recientemente</h2>
          <button type="button" class="recent-clear" onclick="clearRecentlyViewed()">Borrar</button>
        </div>
        <div class="highlight-track" id="recentTrack"></div>
      </div>`;
    anchor.after(section);
  }
  section.hidden = false;
  section.querySelector("#recentTrack").innerHTML = items
    .map((product) => compactProductCard(product, product.category))
    .join("");
}
function clearRecentlyViewed() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch (error) {}
  document.getElementById("recentlyViewed")?.setAttribute("hidden", "");
}

// ---------- Etiqueta "Nuevo" (primeros 7 días en el catálogo) ----------
// fechas.json lo mantiene la copia automática del catálogo (GitHub):
// guarda el día en que apareció cada producto por primera vez.
function isNewProduct(id) {
  const date = FIRST_SEEN[id];
  if (!date) return false;
  const age = (Date.now() - new Date(date + "T00:00:00").getTime()) / 86400000;
  return age >= 0 && age < NEW_DAYS;
}
fetch("fechas.json", { cache: "no-cache" })
  .then((response) => (response.ok ? response.json() : {}))
  .then((data) => {
    FIRST_SEEN = data || {};
    if (hasLoadedOnce && Object.keys(FIRST_SEEN).some(isNewProduct)) renderProducts();
  })
  .catch(() => {});

// ---------- Cuenta regresiva de la agenda ----------
// En el Sheet: fila con category "agenda", name = mensaje (por ejemplo
// "Agenda abierta"), desc = fecha y hora de cierre (2027-01-10 o
// 2027-01-10 18:00). Se muestra primero en la franja de anuncios.
function parseAgendaDate(value) {
  if (value instanceof Date) return value;
  const text = String(value || "").trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (match) return new Date(+match[1], match[2] - 1, +match[3], match[4] ? +match[4] : 23, match[5] ? +match[5] : 59);
  match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (match) return new Date(+match[3], match[2] - 1, +match[1], match[4] ? +match[4] : 23, match[5] ? +match[5] : 59);
  const parsed = new Date(text);
  return isNaN(parsed) ? null : parsed;
}
function agendaMessage() {
  if (!SHEET_AGENDA) return "";
  const end = parseAgendaDate(SHEET_AGENDA.desc || SHEET_AGENDA.cierre);
  if (!end) return "";
  const ms = end.getTime() - Date.now();
  if (ms <= 0) return "";
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const left = days > 0 ? `${days} ${days === 1 ? "día" : "días"} y ${hours} h` : hours > 0 ? `${hours} h y ${minutes} min` : `${minutes} min`;
  return `${String(SHEET_AGENDA.name || "Agenda abierta").trim()} · cierra en ${left}`;
}
function updateAnnouncements() {
  const countdown = agendaMessage();
  // Con fila de agenda, el primer mensaje fijo ("Agenda abierta…") sobra: lo
  // reemplaza la cuenta regresiva y, al cerrar, no debe volver a aparecer.
  const base = SHEET_ANNOUNCEMENTS.length || !SHEET_AGENDA || typeof MENSAJES === "undefined"
    ? SHEET_ANNOUNCEMENTS
    : MENSAJES.slice(1);
  window.setAnnouncements?.(countdown ? [countdown, ...base] : base);
}
setInterval(() => {
  if (SHEET_AGENDA) updateAnnouncements();
}, 60000);

// ---------- Instalar como app ----------
let installPromptEvent = null;
const INSTALL_KEY = "otl_install_dismissed";
function installDismissed() {
  try {
    return Date.now() - Number(localStorage.getItem(INSTALL_KEY) || 0) < 30 * 86400000;
  } catch (error) {
    return true;
  }
}
function showInstallBanner(text, withButton) {
  if (installDismissed() || document.getElementById("installBanner")) return;
  if (window.matchMedia("(display-mode: standalone)").matches) return;
  const banner = document.createElement("div");
  banner.id = "installBanner";
  banner.className = "install-banner";
  banner.setAttribute("role", "region");
  banner.setAttribute("aria-label", "Instalar la app");
  banner.innerHTML = `
    <img src="multimedia/marca/logo-icono.webp" alt="" width="40" height="40">
    <p>${text}</p>
    ${withButton ? '<button type="button" class="btn btn-primary install-yes">Instalar</button>' : ""}
    <button type="button" class="install-close" aria-label="Cerrar">×</button>`;
  banner.querySelector(".install-close").addEventListener("click", () => {
    try {
      localStorage.setItem(INSTALL_KEY, String(Date.now()));
    } catch (error) {}
    banner.remove();
  });
  banner.querySelector(".install-yes")?.addEventListener("click", async () => {
    banner.remove();
    if (!installPromptEvent) return;
    installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    window.trackEvent?.(`app/instalar/${choice.outcome}`);
    installPromptEvent = null;
  });
  document.body.appendChild(banner);
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPromptEvent = event;
  // Se ofrece después de un rato navegando, no apenas abre la página.
  setTimeout(() => showInstallBanner("Ten Off the List en tu celular como una app", true), 20000);
});
// iPhone no tiene botón de instalar: se explica cómo hacerlo.
if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone) {
  setTimeout(
    () => showInstallBanner("Agrega Off the List a tu inicio: toca <strong>Compartir</strong> y luego <strong>Agregar a inicio</strong>", false),
    25000,
  );
}


// ---------- Tiempo de entrega ----------
// Entrega inmediata: ya está en Colombia. Lo demás es por encargo y llega
// en el tiempo de la pregunta frecuente. La columna "entrega" lo cambia.
const DELIVERY_ENCARGO = "Por encargo · llega de 8 a 12 días hábiles después de la compra en Estados Unidos";
function deliveryText(product) {
  if (product.delivery) return `📦 ${product.delivery}`;
  const inStock = (PRODUCTS["entrega-inmediata"] || []).some((p) => p.id === product.id);
  return inStock ? "⚡ Entrega inmediata · ya está en Colombia" : `✈️ ${DELIVERY_ENCARGO}`;
}

// ---------- Búsquedas sin resultado ----------
// Se registran en GoatCounter (busqueda-sin-resultado/<texto>) para saber
// qué productos piden y no tenemos. Se espera a que termine de escribir.
const missedSearches = new Set();
function trackSearchMiss(term) {
  clearTimeout(trackSearchMiss._timer);
  const clean = normalizeSearch(term).replace(/[^a-z0-9ñ ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (clean.length < 3) return;
  trackSearchMiss._timer = setTimeout(() => {
    if (missedSearches.has(clean)) return;
    missedSearches.add(clean);
    window.trackEvent?.(`busqueda-sin-resultado/${clean.replace(/ /g, "-")}`, `Búsqueda sin resultado: ${clean}`);
  }, 1800);
}

// ---------- Referidas ----------
// Un enlace con ?ref=CODIGO guarda quién invitó a la clienta; el código
// viaja en el mensaje del pedido por WhatsApp.
const REF_KEY = "otl_ref";
const OWN_REF_KEY = "otl_my_ref";
(function captureReferral() {
  const code = String(new URLSearchParams(location.search).get("ref") || "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 20);
  if (!code) return;
  try {
    if (localStorage.getItem(OWN_REF_KEY) === code) return;
    localStorage.setItem(REF_KEY, code);
  } catch (error) {}
})();
function referralCode() {
  try {
    return localStorage.getItem(REF_KEY) || "";
  } catch (error) {
    return "";
  }
}
