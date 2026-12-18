/* ============================================================
   ANUNCIO EN MOVIMIENTO · Off the List
   Franja arriba de todas las páginas con mensajes que se desplazan.

   Para cambiar los mensajes, edita la lista MENSAJES.
   Para apagar la franja, pon ANUNCIO_ACTIVO = false.
   ============================================================ */

const ANUNCIO_ACTIVO = true;

const MENSAJES = [
  "✈️ Agenda abierta · Haz tu pedido por encargo desde Estados Unidos",
  "🚚 Enviamos a toda Colombia",
  "💳 Paga con Bancolombia o tarjeta · 50% al pedir y 50% al recibir",
];

(function () {
  if (!ANUNCIO_ACTIVO || !MENSAJES.length || document.querySelector(".announce")) return;

  const escape = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const group = MENSAJES.map((m) => `<span class="announce-item">${escape(m)}</span>`).join("");

  const bar = document.createElement("div");
  bar.className = "announce";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Anuncios");
  bar.innerHTML = `
    <div class="announce-viewport">
      <div class="announce-track">
        <div class="announce-group">${group}</div>
        <div class="announce-group" aria-hidden="true">${group}</div>
      </div>
    </div>
    <button type="button" class="announce-toggle" aria-label="Pausar anuncios" aria-pressed="false">
      <span aria-hidden="true">❚❚</span>
    </button>
  `;

  // Botón de pausa: el movimiento continuo debe poder detenerse.
  const toggle = bar.querySelector(".announce-toggle");
  toggle.addEventListener("click", () => {
    const paused = bar.classList.toggle("is-paused");
    toggle.setAttribute("aria-pressed", paused ? "true" : "false");
    toggle.setAttribute("aria-label", paused ? "Reanudar anuncios" : "Pausar anuncios");
    toggle.firstElementChild.textContent = paused ? "▶" : "❚❚";
  });

  document.body.prepend(bar);
})();
