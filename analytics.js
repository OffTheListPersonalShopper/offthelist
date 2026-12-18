/* ============================================================
   ESTADÍSTICAS DE VISITAS · Off the List
   Usa GoatCounter (https://www.goatcounter.com): gratis, sin cookies
   y sin datos personales. Cuenta visitas a cada página y algunos
   eventos (productos vistos, pedidos enviados por WhatsApp).

   Para activarlo: pon el código de la cuenta en GOATCOUNTER_CODE
   (lo que va antes de .goatcounter.com). Vacío = desactivado.
   Si la persona rechaza las cookies, no se cuenta nada.
   ============================================================ */

const GOATCOUNTER_CODE = "offthelist";

(function () {
  function rejected() {
    try {
      return localStorage.getItem("sg_cookie_consent") === "rejected";
    } catch (error) {
      return false;
    }
  }

  function isLocal() {
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === "file:";
  }

  function load() {
    if (!GOATCOUNTER_CODE || rejected() || isLocal() || window.goatcounter?.count) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://gc.zgo.at/count.js";
    script.dataset.goatcounter = `https://${GOATCOUNTER_CODE}.goatcounter.com/count`;
    document.head.appendChild(script);
  }

  // Cuenta un evento, por ejemplo trackEvent("producto/vaso-stanley", "Vaso Stanley").
  // Si el contador aún no cargó o está desactivado, no hace nada.
  window.trackEvent = function (path, title) {
    if (!GOATCOUNTER_CODE || rejected() || isLocal()) return;
    try {
      window.goatcounter?.count?.({ path, title: title || path, event: true });
    } catch (error) {
      // Las estadísticas nunca deben romper la tienda.
    }
  };

  load();
  // Si alguien cambia su elección de cookies sin recargar la página.
  document.addEventListener("click", (event) => {
    if (event.target.closest?.("#sgCookieAccept")) setTimeout(load, 0);
  });
})();
