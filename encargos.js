/* ============================================================
   ENCARGOS · Off the List
   Página encargos.html: pedir algo por enlace, ver el estado de un
   pedido y crear un código para invitar amigas.

   Seguimiento: el código se consulta en el Google Sheet, pestaña
   "Pedidos" (columnas: codigo, estado, fecha, nota). Solo se devuelve la
   fila de ese código, nunca la lista completa. No escribas nombres,
   teléfonos ni direcciones en esa pestaña.
   ============================================================ */

(function () {
  const SITE_URL = "https://offthelistpersonalshopper.github.io/offthelist/";
  const WA = (text) => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
  const openWa = (text) => window.open(WA(text), "_blank", "noopener");

  const showError = (input, errorEl, show) => {
    errorEl.hidden = !show;
    input.setAttribute("aria-invalid", show ? "true" : "false");
    if (show) input.focus();
  };

  // ---------- Cotizador estimado ----------
  // Precio en la tienda (USD) × dólar del día × un margen que cubre
  // impuesto de la tienda, envío a Colombia y servicio. Es solo una
  // guía: el precio final se confirma por WhatsApp. Ajusta aquí:
  const COTIZADOR = {
    margenMin: 1.35, // precio final ≈ 35% más que el precio en pesos
    margenMax: 1.6, //  hasta 60% más (productos pesados o con impuesto alto)
    dolarRespaldo: 3500, // si no se puede consultar el dólar del día
  };
  let dolarHoy = COTIZADOR.dolarRespaldo;
  fetch("https://open.er-api.com/v6/latest/USD")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const rate = Number(data?.rates?.COP);
      if (rate > 1000 && rate < 10000) dolarHoy = rate;
      updateEstimate();
    })
    .catch(() => {});
  const roundTo = (value, step) => Math.round(value / step) * step;
  function estimateText() {
    const usdInput = document.getElementById("encargoUsd");
    const qtyInput = document.getElementById("encargoCantidad");
    if (!usdInput) return "";
    const usd = parseFloat(String(usdInput.value).replace(",", "."));
    if (!(usd > 0 && usd <= 5000)) return "";
    const qty = Math.max(1, Math.min(50, parseInt(qtyInput?.value, 10) || 1));
    const base = usd * qty * dolarHoy;
    const min = roundTo(base * COTIZADOR.margenMin, 1000);
    const max = roundTo(base * COTIZADOR.margenMax, 1000);
    return `Estimado: ${formatCOP(min)} a ${formatCOP(max)}`;
  }
  function updateEstimate() {
    const out = document.getElementById("encargoEstimado");
    if (!out) return;
    const text = estimateText();
    out.innerHTML = text
      ? `<strong>${text}</strong><span>Es una guía. Te confirmamos el precio exacto por WhatsApp.</span>`
      : "";
  }
  ["encargoUsd", "encargoCantidad"].forEach((id) =>
    document.getElementById(id)?.addEventListener("input", updateEstimate),
  );

  // ---------- Pedir algo por enlace ----------
  const form = document.getElementById("encargoForm");
  if (form) {
    const link = document.getElementById("encargoLink");
    const what = document.getElementById("encargoQue");
    const city = document.getElementById("encargoCiudad");
    const query = new URLSearchParams(location.search).get("q");
    if (query) what.value = query.slice(0, 120);
    try {
      city.value = localStorage.getItem("otl_city") || city.value;
    } catch (error) {}

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const url = link.value.trim();
      const name = what.value.trim();
      const validUrl = !url || /^https?:\/\/[^\s]+\.[^\s]+/i.test(url);
      showError(link, document.getElementById("encargoLinkError"), !validUrl);
      if (!validUrl) return;
      const missing = !url && !name;
      showError(what, document.getElementById("encargoQueError"), missing);
      if (missing) return;

      const detail = document.getElementById("encargoDetalle").value.trim();
      const qty = Math.max(1, Math.min(50, parseInt(document.getElementById("encargoCantidad").value, 10) || 1));
      const where = city.value.trim();
      let message = "Hola Off the List ✨ Quiero pedir por encargo:\n\n";
      if (name) message += `• Producto: ${name}\n`;
      if (url) message += `• Enlace: ${url}\n`;
      if (detail) message += `• Talla, color o tono: ${detail}\n`;
      message += `• Cantidad: ${qty}\n`;
      if (where) message += `• Ciudad: ${where}\n`;
      const usdValue = document.getElementById("encargoUsd")?.value.trim();
      if (usdValue) message += `• Precio en la tienda: US$${usdValue} (${estimateText().toLowerCase()})\n`;
      message += "\n¿Me cotizas el precio final?";
      const ref = window.referralCode?.();
      if (ref) message += `\n\nMe invitó una amiga con el código: ${ref}`;

      let store = "";
      try {
        store = url ? new URL(url).hostname.replace(/^www\./, "") : "sin-enlace";
      } catch (error) {}
      window.trackEvent?.(`whatsapp/encargo-especial/${store}`, "Pedido especial por enlace");
      openWa(message);
    });
  }

  // ---------- Seguimiento ----------
  const STATES = [
    ["recibido", "Pedido recibido"],
    ["comprado", "Comprado en Estados Unidos"],
    ["camino", "En camino a Colombia"],
    ["colombia", "Llegó a Colombia"],
    ["enviado", "Enviado a tu ciudad"],
    ["entregado", "Entregado"],
  ];
  // Se revisan en este orden: "En camino a Colombia" es paso 2, no 3.
  const STEP_RULES = [
    [/entregad/, 5],
    [/enviad|despachad|guia/, 4],
    [/camino|transito|viajando/, 2],
    [/llego|en colombia|bodega|recoger|listo/, 3],
    [/comprad/, 1],
    [/recibid|pagad|confirmad|agenda/, 0],
  ];
  const stepOf = (estado) => {
    const text = window.normalizeSearch ? normalizeSearch(estado) : String(estado).toLowerCase();
    const rule = STEP_RULES.find(([pattern]) => pattern.test(text));
    return rule ? rule[1] : -1;
  };
  const esc = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const trackForm = document.getElementById("trackForm");
  if (trackForm) {
    const input = document.getElementById("trackCode");
    const result = document.getElementById("trackResult");
    const fromUrl = new URLSearchParams(location.search).get("pedido");
    const clean = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);

    const lookup = async (code) => {
      if (code.length < 3) {
        result.innerHTML = `<p class="track-msg">Escribe tu código completo, por ejemplo OTL-4821.</p>`;
        input.focus();
        return;
      }
      result.innerHTML = `<p class="track-msg">Buscando tu pedido…</p>`;
      try {
        const response = await fetch(`${SHEET_JSON_URL}?pedido=${encodeURIComponent(code)}`);
        const data = await response.json();
        if (!data || !data.pedido) {
          result.innerHTML = `
            <p class="track-msg">No encontramos el pedido <strong>${esc(code)}</strong>. Revisa el código o escríbenos.</p>
            <a class="btn btn-outline" href="${WA(`Hola Off the List ✨ Quiero saber cómo va mi pedido ${code}.`)}" target="_blank" rel="noopener">Preguntar por WhatsApp</a>`;
          return;
        }
        const pedido = data.pedido;
        const step = stepOf(pedido.estado || "");
        const steps =
          step >= 0
            ? `<ol class="track-steps">${STATES.map(
                ([, label], i) =>
                  `<li class="${i < step ? "is-done" : i === step ? "is-current" : ""}"${i === step ? ' aria-current="step"' : ""}>${label}</li>`,
              ).join("")}</ol>`
            : "";
        result.innerHTML = `
          <p class="track-status">Pedido <strong>${esc(code)}</strong>: ${esc(pedido.estado || "En proceso")}</p>
          ${pedido.fecha ? `<p class="track-msg">Actualizado: ${esc(pedido.fecha)}</p>` : ""}
          ${pedido.nota ? `<p class="track-msg">${esc(pedido.nota)}</p>` : ""}
          ${steps}`;
        window.trackEvent?.("pedido/seguimiento", "Consulta de pedido");
      } catch (error) {
        result.innerHTML = `
          <p class="track-msg">No pudimos consultar ahora. Inténtalo en un momento o pregúntanos.</p>
          <a class="btn btn-outline" href="${WA(`Hola Off the List ✨ Quiero saber cómo va mi pedido ${code}.`)}" target="_blank" rel="noopener">Preguntar por WhatsApp</a>`;
      }
    };

    trackForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const code = clean(input.value);
      input.value = code;
      lookup(code);
    });
    if (fromUrl) {
      input.value = clean(fromUrl);
      document.getElementById("seguimiento")?.scrollIntoView();
      lookup(input.value);
    }
  }

  // ---------- Invitar amigas ----------
  const refForm = document.getElementById("refForm");
  if (refForm) {
    const nameInput = document.getElementById("refName");
    const box = document.getElementById("refResult");
    const codeEl = document.getElementById("refCode");
    const shareWa = document.getElementById("refShareWa");
    const copyBtn = document.getElementById("refCopy");
    let shareUrl = "";

    const show = (code) => {
      shareUrl = `${SITE_URL}?ref=${encodeURIComponent(code)}`;
      codeEl.textContent = code;
      shareWa.href = `https://wa.me/?text=${encodeURIComponent(
        `Mira Off the List ✨ consiguen productos originales de Estados Unidos y los envían a toda Colombia. Pide con mi código ${code}: ${shareUrl}`,
      )}`;
      box.hidden = false;
    };

    try {
      const saved = localStorage.getItem("otl_my_ref");
      if (saved) show(saved);
    } catch (error) {}

    refForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const base = (window.normalizeSearch ? normalizeSearch(nameInput.value) : nameInput.value.toLowerCase())
        .toUpperCase()
        .replace(/[^A-Z]/g, "")
        .slice(0, 8);
      showError(nameInput, document.getElementById("refNameError"), !base);
      if (!base) return;
      const digits = String(Math.floor(1000 + Math.random() * 9000));
      const code = `${base}-${digits}`;
      try {
        localStorage.setItem("otl_my_ref", code);
      } catch (error) {}
      show(code);
      window.trackEvent?.("referidas/codigo-creado", "Código de referida creado");
    });

    shareWa.addEventListener("click", () => window.trackEvent?.("referidas/compartir", "Compartió su código"));
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        window.showSgToast?.("Enlace copiado ✅");
      } catch (error) {
        window.prompt("Copia tu enlace:", shareUrl);
      }
    });
  }
})();
