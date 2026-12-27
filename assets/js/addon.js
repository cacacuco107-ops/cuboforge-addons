(function () {
  "use strict";

  const mount = document.getElementById("detail-body");
  const CATEGORY_NAMES = { addon: "Add-ons", texturas: "Texturas", packs: "Packs" };

  const params = new URLSearchParams(window.location.search);
  const id = params.get("id");
  const item = ADDONS.filter(function (entry) { return entry.id === id; })[0] || ADDONS[0];

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value + "T12:00:00");
    if (isNaN(date.getTime())) return value;
    return date.toLocaleDateString("es", { day: "numeric", month: "long" });
  }

  function formatDownloads(value) {
    const n = Number(value) || 0;
    if (n <= 0) return "0";
    if (n >= 1000) return (n / 1000).toFixed(1).replace(".", ",") + " mil";
    return String(n);
  }

  if (!item) {
    mount.innerHTML =
      '<div class="empty"><h2>No encontramos este add-on</h2>' +
      '<p><a class="btn btn--ghost" href="index.html">Volver al catálogo</a></p></div>';
    return;
  }

  document.title = item.name + " — CuboForge";

  const tags = (item.tags || [CATEGORY_NAMES[item.category] || "Add-on"]).map(function (tag) {
    return '<span class="tag">' + escapeHtml(tag) + "</span>";
  }).join("");

  const downloadUrl = String(item.download || "");
  let downloadCount = Number(item.downloads) || 0;
  const isMediafire = /mediafire\.com/i.test(downloadUrl);
  const downloadClass = "btn btn--download" + (isMediafire ? " btn--download--mediafire" : "");
  const hostNote = isMediafire
    ? "Hospedado en Mediafire. Se abre en una pestaña nueva."
    : "Archivo hospedado en UC Share. Se abre en una pestaña nueva.";

  const features = (item.features || []).map(function (line) {
    return "<li>" + escapeHtml(line) + "</li>";
  }).join("");

  const steps = (item.install || [
    "Descarga el archivo con el botón de arriba.",
    "Ábrelo y elige Minecraft para importarlo.",
    "Actívalo en los ajustes de tu mundo.",
  ]).map(function (line) {
    return "<li>" + escapeHtml(line) + "</li>";
  }).join("");

  mount.innerHTML =
    '<div class="addon-head">' +
      '<img class="addon-head__icon" src="' + escapeHtml(item.icon) + '" alt="Icono de ' + escapeHtml(item.name) + '">' +
      "<div>" +
        "<h1>" + escapeHtml(item.name) + "</h1>" +
        '<p class="creator">Creado por ' + escapeHtml(item.author || "CuboForge") + "</p>" +
      "</div>" +
    "</div>" +

    '<div class="tags">' + tags + "</div>" +

    '<div class="stats">' +
      '<div class="stat"><span class="stat__label">Descargas</span><span class="stat__value" data-download-count>' + escapeHtml(formatDownloads(downloadCount)) + "</span></div>" +
      '<div class="stat"><span class="stat__label">Actualizado</span><span class="stat__value">' + escapeHtml(formatDate(item.updated)) + "</span></div>" +
      '<div class="stat"><span class="stat__label">Bedrock</span><span class="stat__value">' + escapeHtml(item.mcVersion || "Por confirmar") + "</span></div>" +
      '<div class="stat"><span class="stat__label">Versión</span><span class="stat__value">' + escapeHtml(item.version || "—") + "</span></div>" +
    "</div>" +

    '<div class="tabs" role="tablist">' +
      '<button class="tab is-active" type="button" role="tab" aria-selected="true" data-tab="descargar">Descargar</button>' +
      '<button class="tab" type="button" role="tab" aria-selected="false" data-tab="trae">Qué trae</button>' +
      '<button class="tab" type="button" role="tab" aria-selected="false" data-tab="instalar">Cómo instalar</button>' +
    "</div>" +

    '<section class="panel" data-panel="descargar">' +
      '<div class="download-card">' +
        '<p class="download-card__title">Descarga gratis</p>' +
        '<p class="download-card__text">' + escapeHtml(item.description) + "</p>" +
        '<a class="' + downloadClass + '" href="' + escapeHtml(downloadUrl) + '" target="_blank" rel="noopener noreferrer">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14"/></svg>' +
          "Descargar · Sin anuncios" +
        "</a>" +
        '<p class="download-card__note">' + hostNote + "</p>" +
      "</div>" +
    "</section>" +

    '<section class="panel" data-panel="trae" hidden>' +
      '<h2 class="panel__title">Qué trae</h2>' +
      "<ul class=\"list\">" + features + "</ul>" +
    "</section>" +

    '<section class="panel" data-panel="instalar" hidden>' +
      '<h2 class="panel__title">Cómo instalar</h2>' +
      '<ol class="list list--steps">' + steps + "</ol>" +
    "</section>";

  const countEl = mount.querySelector("[data-download-count]");
  const downloadBtn = mount.querySelector(".btn--download");

  function showCount() {
    if (countEl) countEl.textContent = formatDownloads(downloadCount);
  }

  // trae el contador real del servidor
  fetch("/api/counts", { cache: "no-store" })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      const counts = data && data.counts;
      if (counts && typeof counts[item.id] === "number") {
        downloadCount = counts[item.id];
        showCount();
      }
    })
    .catch(function () {});

  // suma una descarga al pulsar el botón
  if (downloadBtn) {
    downloadBtn.addEventListener("click", function () {
      downloadCount += 1;
      showCount();
      fetch("/api/downloads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id }),
        keepalive: true,
      })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (data && typeof data.count === "number") {
            downloadCount = data.count;
            showCount();
          }
        })
        .catch(function () {});
    });
  }

  const tabButtons = Array.prototype.slice.call(mount.querySelectorAll(".tab"));
  const panels = Array.prototype.slice.call(mount.querySelectorAll(".panel"));

  tabButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      tabButtons.forEach(function (other) {
        const active = other === button;
        other.classList.toggle("is-active", active);
        other.setAttribute("aria-selected", String(active));
      });
      panels.forEach(function (panel) {
        panel.hidden = panel.dataset.panel !== button.dataset.tab;
      });
    });
  });
})();
