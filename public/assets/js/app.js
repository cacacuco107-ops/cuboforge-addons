(function () {
  "use strict";

  const grid = document.getElementById("grid");
  const countEl = document.getElementById("result-count");
  const emptyEl = document.getElementById("empty");
  const emptyText = document.getElementById("empty-text");
  const resetBtn = document.getElementById("reset");

  const searchbar = document.getElementById("searchbar");
  const searchInput = document.getElementById("search");
  const toggleSearch = document.getElementById("toggle-search");
  const closeSearch = document.getElementById("close-search");
  const navSearch = document.getElementById("nav-search");
  const tabs = Array.prototype.slice.call(document.querySelectorAll(".tabbar__item"));

  const CATEGORY_NAMES = {
    addon: "Add-ons",
    texturas: "Texturas",
    packs: "Packs",
  };

  const state = { category: "all", query: "" };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value + "T12:00:00");
    if (isNaN(date.getTime())) return value;
    return date.toLocaleDateString("es", { day: "numeric", month: "long" });
  }

  // Días que un add-on se muestra como "Nuevo" desde su fecha de actualización.
  const NUEVO_DIAS = 14;

  function diasDesde(dateStr) {
    if (!dateStr) return Infinity;
    const date = new Date(dateStr + "T00:00:00");
    if (isNaN(date.getTime())) return Infinity;
    return Math.floor((Date.now() - date.getTime()) / 86400000);
  }

  function formatDownloads(item) {
    const n = Number(item.downloads) || 0;
    if (n <= 0) return diasDesde(item.updated) <= NUEVO_DIAS ? "Nuevo" : "0";
    if (n >= 1000) return (n / 1000).toFixed(1).replace(".", ",") + " mil";
    return String(n);
  }

  function matches(item) {
    if (state.category !== "all" && item.category !== state.category) return false;
    if (!state.query) return true;
    const haystack = [item.name, item.description, item.author, CATEGORY_NAMES[item.category]]
      .join(" ")
      .toLowerCase();
    return haystack.indexOf(state.query) !== -1;
  }

  function cardHtml(item) {
    const label = CATEGORY_NAMES[item.category] || "Contenido";
    return (
      '<a class="card" href="addon.html?id=' + encodeURIComponent(item.id) + '">' +
      '<div class="card__media">' +
      '<img src="' + escapeHtml(item.icon) + '" alt="Icono de ' + escapeHtml(item.name) + '" loading="lazy">' +
      '<span class="card__badge">' + escapeHtml(label.toUpperCase()) + "</span>" +
      "</div>" +
      '<div class="card__body">' +
      '<h2 class="card__title">' + escapeHtml(item.name) + "</h2>" +
      '<p class="card__downloads">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14"/></svg>' +
      escapeHtml(formatDownloads(item)) +
      "</p>" +
      '<p class="card__date">' + escapeHtml(formatDate(item.updated)) + "</p>" +
      "</div>" +
      "</a>"
    );
  }

  function applyCategory(category) {
    if (category === "buscar") {
      state.category = "all";
      openSearch();
    } else {
      state.category = CATEGORY_NAMES[category] ? category : "all";
    }

    tabs.forEach(function (tab) {
      const nav = tab.dataset.nav;
      const active =
        (state.category === "all" && nav === "inicio") || nav === state.category;
      tab.classList.toggle("is-active", Boolean(active));
    });

    render();
  }

  function render() {
    const visible = ADDONS.filter(matches);

    grid.innerHTML = visible.map(cardHtml).join("");
    emptyEl.hidden = visible.length > 0;

    if (visible.length === 0) {
      emptyText.textContent = state.query
        ? 'No encontramos nada con "' + state.query + '".'
        : "Aún no hay " + (CATEGORY_NAMES[state.category] || "contenido") + " publicados.";
    }

    const total = ADDONS.length;
    countEl.textContent =
      visible.length === total
        ? total + (total === 1 ? " resultado" : " resultados")
        : visible.length + " de " + total + " resultados";
  }

  function openSearch() {
    searchbar.hidden = false;
    toggleSearch.setAttribute("aria-expanded", "true");
    window.setTimeout(function () { searchInput.focus(); }, 30);
  }

  function closeSearchBar() {
    searchbar.hidden = true;
    toggleSearch.setAttribute("aria-expanded", "false");
  }

  toggleSearch.addEventListener("click", function () {
    if (searchbar.hidden) openSearch();
    else closeSearchBar();
  });

  closeSearch.addEventListener("click", closeSearchBar);

  navSearch.addEventListener("click", function (event) {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: "smooth" });
    openSearch();
  });

  searchInput.addEventListener("input", function () {
    state.query = searchInput.value.trim().toLowerCase();
    render();
  });

  resetBtn.addEventListener("click", function () {
    state.query = "";
    searchInput.value = "";
    applyCategory("all");
  });

  grid.addEventListener("error", function (event) {
    if (event.target.tagName === "IMG") event.target.classList.add("is-broken");
  }, true);

  window.addEventListener("hashchange", function () {
    applyCategory(window.location.hash.replace("#", ""));
  });

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      const nav = tab.dataset.nav;
      if (nav === "buscar" || nav === "inicio") return;
      // deja que el hash haga el trabajo; hashchange aplica el filtro
      if (window.location.hash === "#" + nav) applyCategory(nav);
    });
  });

  state.query = "";
  applyCategory(window.location.hash.replace("#", ""));

  // contadores reales de descargas
  fetch("/api/counts", { cache: "no-store" })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      const counts = data && data.counts;
      if (!counts) return;
      let changed = false;
      ADDONS.forEach(function (entry) {
        if (typeof counts[entry.id] === "number" && counts[entry.id] !== entry.downloads) {
          entry.downloads = counts[entry.id];
          changed = true;
        }
      });
      if (changed) render();
    })
    .catch(function () {});
})();
