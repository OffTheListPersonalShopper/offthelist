/* ============================================================
   MI LISTA DE DESEOS · Off the List
   "Tu lista de deseos, entregada."
   La clienta guarda productos con el corazón y luego envía su lista
   completa por WhatsApp. Se guarda en el navegador (sin cuentas).
   Necesita products.js y cart.js cargados antes.
   ============================================================ */

const WISHLIST_KEY = "otl_wishlist";

function getWishlist() {
  try {
    const list = JSON.parse(localStorage.getItem(WISHLIST_KEY));
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch (error) {
    return [];
  }
}

function saveWishlist(list) {
  try {
    localStorage.setItem(WISHLIST_KEY, JSON.stringify([...new Set(list)]));
  } catch (error) {
    // Sin almacenamiento: la lista vive solo mientras la página esté abierta.
  }
  updateWishUi();
}

window.isInWishlist = (id) => getWishlist().includes(id);

function toggleWishlist(id) {
  const list = getWishlist();
  const product = typeof PRODUCT_INDEX !== "undefined" ? PRODUCT_INDEX[id] : null;
  const saved = list.includes(id);
  saveWishlist(saved ? list.filter((item) => item !== id) : [...list, id]);
  if (!saved) {
    window.trackEvent?.(`lista/${id}`, `Guardado en mi lista: ${product?.name || id}`);
    showWishToast(product);
  } else if (typeof showSgToast === "function") {
    showSgToast("Quitado de tu lista");
  }
}

// Aviso con acceso directo a la lista.
function showWishToast(product) {
  let toast = document.getElementById("wishToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "wishToast";
    toast.className = "cart-toast added-toast";
    toast.setAttribute("role", "status");
    document.body.appendChild(toast);
  }
  const name = product?.name ? product.name : "Producto";
  toast.innerHTML = `<span class="added-toast-text">♥ ${escapeHtml(name)} en tu lista</span>
    <button type="button" onclick="openWishlist()">Ver lista</button>`;
  toast.classList.add("show");
  clearTimeout(showWishToast.timer);
  showWishToast.timer = setTimeout(() => toast.classList.remove("show"), 3200);
}

// Productos guardados que siguen en el catálogo.
function wishProducts() {
  if (typeof PRODUCT_INDEX === "undefined") return [];
  return getWishlist()
    .map((id) => PRODUCT_INDEX[id])
    .filter(Boolean);
}

// Corazones, contadores y panel al día.
function updateWishUi() {
  const list = getWishlist();
  document.querySelectorAll("[data-wish-id]").forEach((button) => {
    button.setAttribute("aria-pressed", list.includes(button.dataset.wishId) ? "true" : "false");
  });
  const count = wishProducts().length;
  document.querySelectorAll(".wish-count").forEach((badge) => {
    badge.textContent = count;
    badge.hidden = !count;
  });
  renderWishlist();
}

function wishMessage(items) {
  const lines = items.map((product, index) => {
    const price = product.price
      ? `${product.hasSizePricing ? "desde " : ""}${formatCOP(product.price)}`
      : "precio por confirmar";
    const state = product.stock ? "" : " (agotado: ¿lo consiguen por encargo?)";
    return `${index + 1}. ${product.name} · ${price}${state}\n${productPageUrl(product.id)}`;
  });
  return `Hola Off the List ✨ Esta es mi lista de deseos:\n\n${lines.join("\n\n")}\n\n¿Me ayudan con disponibilidad y envío?`;
}

function renderWishlist() {
  const body = document.getElementById("wishItems");
  const send = document.getElementById("wishSend");
  if (!body || !send) return;
  const items = wishProducts();

  if (!items.length) {
    body.innerHTML = `
      <div class="cart-empty wish-empty">
        <p><strong>Tu lista de deseos está vacía.</strong><br>
        Toca el ♥ en los productos que te gusten y envíanos tu lista completa por WhatsApp.</p>
      </div>`;
    send.hidden = true;
    document.getElementById("wishGift")?.setAttribute("hidden", "");
    return;
  }

  send.hidden = false;
  document.getElementById("wishGift")?.removeAttribute("hidden");
  send.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(wishMessage(items))}`;
  body.innerHTML = items
    .map((product) => {
      const id = escapeHtml(product.id);
      const name = escapeHtml(product.name);
      const image = product.img
        ? `<img src="${escapeHtml(smallImg(product.img))}" alt="" loading="lazy">`
        : `<span>${name.charAt(0)}</span>`;
      return `
        <div class="cart-line wish-line">
          <button type="button" class="line-media" onclick="openFromWishlist('${id}')" aria-label="Ver ${name}">${image}</button>
          <div class="line-info">
            <h5>${name}</h5>
            <p class="wish-line-price">${product.stock ? `${product.hasSizePricing ? "Desde " : ""}${formatCOP(product.price)}` : "Agotado · se puede pedir por encargo"}</p>
            <div class="wish-line-actions">
              <button type="button" class="wish-line-add" onclick="openFromWishlist('${id}')">${product.stock ? "Agregar al carrito" : "Ver producto"}</button>
              <button type="button" class="line-remove" onclick="toggleWishlist('${id}')">Quitar</button>
            </div>
          </div>
        </div>`;
    })
    .join("");
}

function openFromWishlist(id) {
  closeWishlist();
  openProductModal(id);
}

let lastFocusedBeforeWish = null;

function openWishlist() {
  injectWishlist();
  renderWishlist();
  lastFocusedBeforeWish = document.activeElement;
  document.getElementById("wishOverlay").classList.add("open");
  document.getElementById("wishDrawer").classList.add("open");
  document.getElementById("wishClose").focus();
  window.trackEvent?.("lista/abrir", "Abrió mi lista de deseos");
}

function closeWishlist() {
  document.getElementById("wishOverlay")?.classList.remove("open");
  const drawer = document.getElementById("wishDrawer");
  if (!drawer?.classList.contains("open")) return;
  drawer.classList.remove("open");
  lastFocusedBeforeWish?.focus?.();
}

function injectWishlist() {
  if (document.getElementById("wishDrawer")) return;

  const overlay = document.createElement("div");
  overlay.id = "wishOverlay";
  overlay.className = "cart-overlay";
  overlay.addEventListener("click", closeWishlist);

  const drawer = document.createElement("div");
  drawer.id = "wishDrawer";
  drawer.className = "cart-drawer wish-drawer";
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-modal", "true");
  drawer.setAttribute("aria-labelledby", "wishHeading");
  drawer.innerHTML = `
    <div class="cart-head">
      <h3 id="wishHeading">Mi lista de deseos</h3>
      <button type="button" id="wishClose" class="cart-close" aria-label="Cerrar mi lista" onclick="closeWishlist()">×</button>
    </div>
    <div class="cart-items" id="wishItems"></div>
    <div class="cart-foot">
      <a id="wishSend" class="btn btn-wa btn-block" target="_blank" rel="noopener" hidden>
        Enviar mi lista por WhatsApp
      </a>
      <button type="button" id="wishGift" class="btn btn-outline btn-block" hidden>
        🎁 Compartir mi lista para que me regalen
      </button>
      <p class="cart-note">Tu lista se guarda en este celular o computador.</p>
    </div>`;
  document.body.append(overlay, drawer);

  drawer.querySelector("#wishGift").addEventListener("click", shareGiftList);
  drawer.querySelector("#wishSend").addEventListener("click", () =>
    window.trackEvent?.("whatsapp/lista-deseos", "Lista de deseos enviada por WhatsApp"),
  );

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && drawer.classList.contains("open")) closeWishlist();
  });
}

const HEART_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.9 4 7.4 4c2 0 3.5 1.1 4.6 2.7C13.1 5.1 14.6 4 16.6 4c3.5 0 5.8 3.6 4.6 7.1-1.7 4.8-9.2 9.4-9.2 9.4z"/></svg>';

// Accesos a la lista: corazón en el encabezado (computador) y botón
// "Mi lista" en la barra de abajo (celular y tablet).
function injectWishEntryPoints() {
  const headerCart = document.querySelector(".site-header .icon-btn[data-cart-toggle]");
  if (headerCart && !document.querySelector(".wish-header-btn")) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-btn wish-header-btn";
    button.setAttribute("aria-label", "Ver mi lista de deseos");
    button.innerHTML = `${HEART_ICON}<span class="wish-count" hidden>0</span>`;
    button.addEventListener("click", openWishlist);
    headerCart.before(button);
  }

  // En la barra de abajo, "Mi lista" toma el lugar de "Categorías"
  // (las categorías siguen en el menú ☰ y en la portada).
  const menuButton = document.querySelector(".bottom-nav [data-bottom-menu]");
  if (menuButton && !document.querySelector(".bottom-nav-wish")) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bottom-nav-wish";
    button.setAttribute("aria-label", "Ver mi lista de deseos");
    button.innerHTML = `${HEART_ICON}<span>Mi lista</span><b class="wish-count" hidden>0</b>`;
    button.addEventListener("click", openWishlist);
    menuButton.replaceWith(button);
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  injectWishEntryPoints();
  await window.PRODUCTS_READY;
  injectWishlist();
  updateWishUi();
  openGiftListFromUrl();
});

// ---------- Lista para regalar ----------
// La clienta comparte un enlace con los productos de su lista
// (?lista=id1,id2). Quien lo abre ve la lista y puede pedir el regalo.
const SITE_HOME = "https://offthelistpersonalshopper.github.io/offthelist/";

async function shareGiftList() {
  const ids = wishProducts().map((product) => product.id).slice(0, 30);
  if (!ids.length) return;
  const url = `${SITE_HOME}?lista=${ids.map(encodeURIComponent).join(",")}`;
  const text = "🎁 Esta es mi lista de deseos en Off the List. Si me quieres dar un regalo, aquí está:";
  window.trackEvent?.("lista/compartir-regalo", "Compartió su lista para regalo");
  if (navigator.share) {
    try {
      await navigator.share({ title: "Mi lista de deseos", text, url });
      return;
    } catch (error) {
      if (error && error.name === "AbortError") return;
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, "_blank", "noopener");
}

function openGiftListFromUrl() {
  const raw = new URLSearchParams(location.search).get("lista");
  if (!raw || typeof PRODUCT_INDEX === "undefined") return;
  const items = [...new Set(raw.split(","))]
    .slice(0, 30)
    .map((id) => PRODUCT_INDEX[id.trim()])
    .filter(Boolean);
  if (!items.length) return;

  let dialog = document.getElementById("giftDialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "giftDialog";
    dialog.className = "size-guide gift-dialog";
    dialog.setAttribute("aria-labelledby", "giftTitle");
    document.body.appendChild(dialog);
  }
  const lines = items
    .map((product) => {
      const id = escapeHtml(product.id);
      const name = escapeHtml(product.name);
      const image = product.img ? `<img src="${escapeHtml(smallImg(product.img))}" alt="" loading="lazy">` : `<span>${name.charAt(0)}</span>`;
      const price = product.stock
        ? `${product.priceFrom ? "Desde " : ""}${formatCOP(product.price)}`
        : "Agotado · se puede pedir por encargo";
      return `
        <li class="cart-line wish-line">
          <button type="button" class="line-media" data-gift-open="${id}" aria-label="Ver ${name}">${image}</button>
          <div class="line-info">
            <h5>${name}</h5>
            <p class="wish-line-price">${price}</p>
            <a class="wish-line-add" target="_blank" rel="noopener"
              href="https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
                `Hola Off the List ✨ Quiero regalar este producto de una lista de deseos:\n${product.name}\n${productPageUrl(product.id)}`,
              )}">Regalar este</a>
          </div>
        </li>`;
    })
    .join("");
  dialog.innerHTML = `
    <div class="size-guide-head">
      <h2 id="giftTitle">🎁 Lista de deseos</h2>
      <button type="button" class="cart-close" aria-label="Cerrar la lista" data-gift-close>×</button>
    </div>
    <p class="gift-intro">Alguien compartió contigo lo que le gustaría recibir. Elige un regalo y te ayudamos por WhatsApp.</p>
    <ul class="gift-list">${lines}</ul>`;
  dialog.querySelector("[data-gift-close]").addEventListener("click", () => dialog.close());
  dialog.querySelectorAll("[data-gift-open]").forEach((button) =>
    button.addEventListener("click", () => {
      dialog.close();
      openProductModal(button.dataset.giftOpen);
    }),
  );
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.querySelectorAll(".wish-line-add").forEach((link) =>
    link.addEventListener("click", () => window.trackEvent?.("whatsapp/regalo", "Pidió un regalo de una lista")),
  );
  dialog.showModal();
  window.trackEvent?.("lista/abrir-regalo", "Abrió una lista de regalo");
}

// Corazones nuevos (catálogo redibujado, ficha abierta) quedan al día.
new MutationObserver(() => {
  const list = getWishlist();
  document.querySelectorAll("[data-wish-id]").forEach((button) => {
    const pressed = list.includes(button.dataset.wishId) ? "true" : "false";
    if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
  });
}).observe(document.documentElement, { childList: true, subtree: true });

// Si la lista cambia en otra pestaña.
window.addEventListener("storage", (event) => {
  if (event.key === WISHLIST_KEY) updateWishUi();
});
