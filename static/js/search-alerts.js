(() => {
  "use strict";

  const lang = document.documentElement.lang || window.SEA_CONFIG?.language || "ar";
  const ar = lang.toLowerCase().startsWith("ar");
  const t = (a, e) => ar ? a : e;
  const $ = (id) => document.getElementById(id);
  const form = $("sea-search-form");
  const input = $("sea-search");
  const results = $("search-results");
  if (!form || !input || !results || window.SEA_SEARCH_ALERTS) return;

  const state = { timer: null, request: 0, items: [], active: -1 };
  const coordPattern = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

  function parseCoordinates(value) {
    const match = value.match(coordPattern);
    if (!match) return null;
    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
      latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
      ? { latitude, longitude } : null;
  }

  const knownPorts = [
    { name: "ميناء طنجة · المغرب", en: "Port of Tangier · Morocco", latitude: 35.783, longitude: -5.800 },
    { name: "طنجة المتوسط · المغرب", en: "Tangier Med · Morocco", latitude: 35.889, longitude: -5.504 },
    { name: "ميناء الدار البيضاء · المغرب", en: "Port of Casablanca · Morocco", latitude: 33.604, longitude: -7.612 },
    { name: "ميناء العرائش · المغرب", en: "Port of Larache · Morocco", latitude: 35.193, longitude: -6.156 },
    { name: "ميناء أكادير · المغرب", en: "Port of Agadir · Morocco", latitude: 30.423, longitude: -9.612 },
    { name: "ميناء الجزيرة الخضراء · إسبانيا", en: "Port of Algeciras · Spain", latitude: 36.132, longitude: -5.439 },
    { name: "ميناء روتردام · هولندا", en: "Port of Rotterdam · Netherlands", latitude: 51.949, longitude: 4.143 },
    { name: "ميناء سنغافورة", en: "Port of Singapore", latitude: 1.264, longitude: 103.840 },
    { name: "قناة السويس · مصر", en: "Suez Canal · Egypt", latitude: 30.457, longitude: 32.350 },
    { name: "ميناء مرسيليا · فرنسا", en: "Port of Marseille · France", latitude: 43.342, longitude: 5.342 }
  ];

  function getKnownPorts(query) {
    const needle = query.trim().toLocaleLowerCase();
    return knownPorts.filter(port => (port.name + " " + port.en).toLocaleLowerCase().includes(needle))
      .map(port => ({ kind: "place", label: ar ? port.name : port.en,
        detail: t("ميناء · ", "PORT · ") + port.latitude.toFixed(4) + ", " + port.longitude.toFixed(4),
        latitude: port.latitude, longitude: port.longitude }));
  }

  function getVessels(query) {
    const api = window.SEA_AIS;
    if (!api || !Array.isArray(api.vessels)) return [];
    const needle = query.trim().toLocaleLowerCase();
    return api.vessels.filter(v => {
      const name = String(v.name || v.shipName || "").toLocaleLowerCase();
      const mmsi = String(v.mmsi || v.MMSI || "");
      return name.includes(needle) || mmsi.includes(needle);
    }).slice(0, 6).map(v => ({
      kind: "vessel", label: v.name || v.shipName || t("سفينة بدون اسم", "Unnamed vessel"),
      detail: "MMSI " + (v.mmsi || v.MMSI || "—"),
      vessel: v, latitude: Number(v.latitude), longitude: Number(v.longitude)
    }));
  }

  async function geocode(query, signal) {
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name: query, count: "7", language: ar ? "ar" : "en", format: "json" });
    const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("Geocoding HTTP " + response.status);
    const data = await response.json();
    return (data.results || []).map(place => ({
      kind: "place",
      label: [place.name, place.admin1, place.country].filter(Boolean).join(" · "),
      detail: [place.feature, place.latitude.toFixed(4) + ", " + place.longitude.toFixed(4)].filter(Boolean).join(" · "),
      latitude: place.latitude, longitude: place.longitude
    }));
  }

  function render(items, query) {
    state.items = items;
    state.active = -1;
    results.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "search-empty";
      empty.textContent = t("لا توجد نتائج مطابقة.", "No matching results.");
      results.append(empty);
      results.hidden = false;
      return;
    }
    items.forEach((item, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "search-result";
      button.setAttribute("role", "option");
      button.dataset.index = String(index);
      const copy = document.createElement("span");
      copy.className = "search-result-copy";
      const name = document.createElement("strong");
      name.textContent = item.label;
      const detail = document.createElement("small");
      detail.textContent = item.detail || (item.kind === "vessel" ? t("سفينة · AIS", "Vessel · AIS") : t("موقع", "Location"));
      copy.append(name, detail);
      const type = document.createElement("span");
      type.className = "search-result-type";
      type.textContent = item.kind === "vessel" ? t("سفينة", "VESSEL") : t("مكان", "PLACE");
      button.append(copy, type);
      button.addEventListener("click", () => choose(item));
      results.append(button);
    });
    results.hidden = false;
  }

  function choose(item) {
    results.hidden = true;
    input.value = item.label;
    if (item.kind === "vessel") {
      if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) return;
      window.SEA_MAP_API?.selectVessel(item.vessel, item.latitude, item.longitude);
      return;
    }
    window.SEA_MAP_API?.selectPoint(item.latitude, item.longitude, {
      title: item.label, kind: t("موقع جغرافي", "GEOGRAPHIC LOCATION"), zoom: 8
    });
  }

  async function search(query) {
    const request = ++state.request;
    const vesselResults = getVessels(query);
    const portResults = getKnownPorts(query);
    render([...vesselResults, ...portResults], query);
    const controller = new AbortController();
    state.controller?.abort();
    state.controller = controller;
    try {
      const places = await geocode(query, controller.signal);
      if (request !== state.request) return;
      const localResults = [...vesselResults, ...portResults];
      const seen = new Set(localResults.map(v => v.label.toLowerCase()));
      const merged = [...localResults, ...places.filter(p => {
        const key = p.label.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key); return true;
      })].slice(0, 10);
      render(merged, query);
    } catch (error) {
      if (error.name !== "AbortError" && request === state.request) {
        console.warn("SEA geocoding failed:", error);
        render([...vesselResults, ...portResults], query);
        if (!vesselResults.length && !portResults.length) {
          const empty = document.createElement("div");
          empty.className = "search-empty";
          empty.textContent = t("تعذر البحث عن الأماكن حالياً.", "Place search is temporarily unavailable.");
          results.replaceChildren(empty);
          results.hidden = false;
        }
      }
    }
  }

  function scheduleSearch(event) {
    event?.stopImmediatePropagation();
    clearTimeout(state.timer);
    const query = input.value.trim();
    state.controller?.abort();
    if (!query) { state.request++; results.hidden = true; results.replaceChildren(); return; }
    const coordinates = parseCoordinates(query);
    if (coordinates) {
      render([{ kind: "coordinates", label: t("الانتقال إلى الإحداثيات", "Go to coordinates"),
        detail: coordinates.latitude + ", " + coordinates.longitude, ...coordinates }], query);
      return;
    }
    if (query.length < 2) { results.hidden = true; return; }
    state.timer = setTimeout(() => search(query), 400);
  }

  function submitSearch(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const query = input.value.trim();
    if (!query) return;
    const coordinates = parseCoordinates(query);
    if (coordinates) {
      choose({ kind: "place", label: query, ...coordinates });
      return;
    }
    if (state.items.length) { choose(state.items[0]); return; }
    clearTimeout(state.timer);
    search(query);
  }

  input.addEventListener("input", scheduleSearch, true);
  form.addEventListener("submit", submitSearch, true);
  input.addEventListener("keydown", event => {
    if (results.hidden || !state.items.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      state.active = (state.active + (event.key === "ArrowDown" ? 1 : -1) + state.items.length) % state.items.length;
      results.querySelectorAll(".search-result").forEach((node, i) => node.classList.toggle("is-highlighted", i === state.active));
    } else if (event.key === "Enter" && state.active >= 0) {
      event.preventDefault(); event.stopImmediatePropagation(); choose(state.items[state.active]);
    } else if (event.key === "Escape") results.hidden = true;
  }, true);
  document.addEventListener("click", event => {
    if (!form.contains(event.target)) results.hidden = true;
  });

  window.SEA_SEARCH_ALERTS = { search, parseCoordinates };
})();