/* SEA — Digitraffic Marine AIS integration.
 * Coverage is regional: Finnish waterways and the Baltic Sea, not global.
 */
(() => {
  "use strict";

  const config = window.SEA_CONFIG || {};
  const endpoint = String(config.digitrafficProxyUrl || "").trim();
  const ar = (document.documentElement.lang || config.language || "ar").startsWith("ar");
  const t = (a, e) => ar ? a : e;
  const SOURCE_ID = "sea-ais-vessels";
  const LAYER_ID = "sea-ais-vessel-icons";
  const CLUSTER_ID = "sea-ais-cluster-circles";
  const CLUSTER_COUNT_ID = "sea-ais-cluster-count";
  const TRAIL_SOURCE_ID = "sea-ais-vessel-trail";
  const TRAIL_LAYER_ID = "sea-ais-vessel-trail-line";
  const WATCHLIST_KEY = "sea:ais:watchlist:v1";
  const POLL_MS = 60000;
  const STALE_MS = 30 * 60 * 1000;
  const TRACK_LIMIT = 20;

  let map = null;
  let enabled = false;
  let timer = null;
  let debounce = null;
  let abortController = null;
  let fetching = false;
  let vessels = new Map();
  let tracks = new Map();
  let watchlist = readWatchlist();
  let selectedMmsi = null;
  let filter = "all";
  let lastFetchKey = "";
  let lastFetchAt = 0;

  const finite = value => value === null || value === undefined || value === "" ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
  const validCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const angle = value => Number.isFinite(value) && value >= 0 && value < 360 ? value : null;
  const category = value => {
    const n = Number(value);
    const s = String(value || "").toLowerCase();
    if ((n >= 80 && n <= 89) || /tanker|oil|chemical|gas/.test(s)) return "tanker";
    if (n === 30 || /fish/.test(s)) return "fishing";
    if (n === 36 || n === 37 || /yacht|pleasure|sail/.test(s)) return "yacht";
    if ((n >= 60 && n <= 69) || /passenger|ferry|cruise/.test(s)) return "passenger";
    if ((n >= 70 && n <= 79) || /cargo|container|bulk/.test(s)) return "cargo";
    return "other";
  };

  function navStatus(value) {
    const labels = ar
      ? ["تحت المحرك", "راسية", "ليست تحت القيادة", "قدرتها محدودة", "مقيدة بالغاطس", "مربوطة", "جانحة", "في الصيد", "تحت الشراع"]
      : ["Under way using engine", "At anchor", "Not under command", "Restricted manoeuvrability", "Constrained by draught", "Moored", "Aground", "Engaged in fishing", "Under sail"];
    const code = Number(value);
    return Number.isInteger(code) && code >= 0 && code <= 8 ? labels[code] : t("غير معروف", "Unknown");
  }

  function readWatchlist() {
    try {
      const value = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || "[]");
      return new Set(Array.isArray(value) ? value.map(String) : []);
    } catch (_) { return new Set(); }
  }

  function setStatus(message, state = "notice") {
    const node = document.getElementById("ais-status");
    if (node) { node.textContent = message; node.dataset.state = state; }
    const dot = document.getElementById("ais-connection-dot");
    if (dot) dot.dataset.state = state;
  }

  function ensureMap() {
    const api = window.SEA_MAP_API;
    if (!api?.map) return false;
    map = api.map;
    if (!map.isStyleLoaded()) return false;

    if (!map.getSource(SOURCE_ID)) {
      map.addSource(SOURCE_ID, {
        type: "geojson", data: { type: "FeatureCollection", features: [] },
        cluster: true, clusterRadius: 54, clusterMaxZoom: 9, clusterMinPoints: 2
      });
    }
    if (!map.getSource(TRAIL_SOURCE_ID)) {
      map.addSource(TRAIL_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!map.getLayer(TRAIL_LAYER_ID)) {
      map.addLayer({
        id: TRAIL_LAYER_ID, type: "line", source: TRAIL_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffd166", "line-width": 3, "line-opacity": 0.9, "line-dasharray": [2, 1.5] }
      });
    }
    if (!map.getLayer(CLUSTER_ID)) {
      map.addLayer({
        id: CLUSTER_ID, type: "circle", source: SOURCE_ID, filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], "#2389ad", 10, "#1caa91", 30, "#e3a83d", 75, "#dc6654"],
          "circle-radius": ["step", ["get", "point_count"], 17, 10, 21, 30, 26, 75, 31],
          "circle-opacity": 0.9, "circle-stroke-width": 2, "circle-stroke-color": "#eaf8fa"
        }
      });
      map.on("click", CLUSTER_ID, async event => {
        const feature = event.features?.[0];
        if (!feature) return;
        try {
          const zoom = await map.getSource(SOURCE_ID).getClusterExpansionZoom(Number(feature.properties.cluster_id));
          map.easeTo({ center: feature.geometry.coordinates, zoom: Math.min(zoom, 18), duration: 450 });
        } catch (error) { console.warn("Digitraffic cluster expansion failed:", error); }
      });
    }
    if (!map.getLayer(CLUSTER_COUNT_ID)) {
      map.addLayer({
        id: CLUSTER_COUNT_ID, type: "symbol", source: SOURCE_ID, filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"] },
        paint: { "text-color": "#fff", "text-halo-color": "#12313d", "text-halo-width": 0.8 }
      });
    }
    if (!map.getLayer(LAYER_ID)) {
      map.addLayer({
        id: LAYER_ID, type: "symbol", source: SOURCE_ID, filter: ["!", ["has", "point_count"]],
        layout: {
          "text-field": "▲", "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 2, 11, 6, 16, 11, 21],
          "text-allow-overlap": true, "text-ignore-placement": true,
          "text-rotation-alignment": "map",
          "text-rotate": ["coalesce", ["get", "course"], ["get", "heading"], 0]
        },
        paint: {
          "text-color": ["case", ["==", ["get", "watched"], true], "#ffd166",
            ["match", ["get", "category"], "tanker", "#f08b45", "fishing", "#e4c64d", "passenger", "#64c9e8", "yacht", "#c49bff", "cargo", "#5bd6c4", "#b4c3cc"]],
          "text-halo-color": "#07141d", "text-halo-width": 1.3
        }
      });
      map.on("click", LAYER_ID, event => {
        const feature = event.features?.[0];
        const vessel = feature && vessels.get(String(feature.properties.mmsi));
        if (vessel) selectVessel(vessel);
      });
    }
    refreshSource();
    return true;
  }

  function refreshSource() {
    if (!map?.getSource(SOURCE_ID)) return;
    const visible = [...vessels.values()].filter(v => filter === "all" || v.category === filter);
    const features = visible.map(v => ({
      type: "Feature", id: v.mmsi,
      geometry: { type: "Point", coordinates: [v.longitude, v.latitude] },
      properties: { mmsi: v.mmsi, name: v.name, category: v.category, course: v.course, heading: v.heading, watched: watchlist.has(v.mmsi) }
    }));
    map.getSource(SOURCE_ID).setData({ type: "FeatureCollection", features });
    const count = document.getElementById("ais-vessel-count");
    if (count) count.textContent = String(visible.length);
    const hudCount = document.getElementById("hud-vessel-count");
    if (hudCount) hudCount.textContent = String(visible.length).padStart(2, "0");
    updateTrail();
    updateWatchButton();
  }

  function updateTrail() {
    if (!map?.getSource(TRAIL_SOURCE_ID)) return;
    const history = selectedMmsi ? tracks.get(selectedMmsi) || [] : [];
    const features = history.length > 1 ? [{
      type: "Feature", properties: { mmsi: selectedMmsi },
      geometry: { type: "LineString", coordinates: history }
    }] : [];
    map.getSource(TRAIL_SOURCE_ID).setData({ type: "FeatureCollection", features });
  }

  function updateWatchButton() {
    const button = document.getElementById("vessel-watch-toggle");
    if (!button) return;
    const active = Boolean(selectedMmsi && watchlist.has(selectedMmsi));
    button.textContent = active ? t("★ إلغاء متابعة السفينة", "★ Stop following") : t("☆ متابعة السفينة", "☆ Follow vessel");
    button.setAttribute("aria-pressed", String(active));
    button.classList.toggle("is-watching", active);
    button.disabled = !selectedMmsi;
  }

  function renderSelected(vessel) {
    const data = {
      ...vessel,
      type: vessel.shipTypeCode ?? vessel.category,
      heading: vessel.heading == null ? "—" : Math.round(vessel.heading) + "°",
      course: vessel.course == null ? "—" : Math.round(vessel.course) + "°",
      navStatus: vessel.navStatus || t("غير معروف", "Unknown"),
      lastUpdated: vessel.timestamp ? new Date(vessel.timestamp).toLocaleString(ar ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : "—"
    };
    window.SEA_MAP_API?.selectVessel?.(data, vessel.latitude, vessel.longitude);
  }

  async function loadMetadata(vessel) {
    if (!endpoint || vessel.metadataLoaded || vessel.metadataLoading) return;
    vessel.metadataLoading = true;
    try {
      const url = new URL(endpoint, window.location.href);
      url.pathname = url.pathname.replace(/\/ais\/?$/, "/vessel");
      url.search = new URLSearchParams({ mmsi: vessel.mmsi }).toString();
      const response = await fetch(url, { headers: { accept: "application/json" } });
      if (!response.ok) return;
      const payload = await response.json();
      const metadata = payload.vessel || {};
      const current = vessels.get(vessel.mmsi);
      if (!current) return;
      current.name = metadata.name || current.name;
      current.destination = metadata.destination || current.destination;
      current.shipTypeCode = metadata.shipType ?? current.shipTypeCode;
      current.category = category(current.shipTypeCode);
      current.imo = metadata.imo ?? null;
      current.callSign = metadata.callSign || "";
      current.draught = Number.isFinite(Number(metadata.draught)) ? Number(metadata.draught) / 10 : null;
      current.metadataLoaded = true;
      refreshSource();
      if (selectedMmsi === vessel.mmsi) renderSelected(current);
    } catch (error) {
      console.warn("Digitraffic metadata lookup failed:", error);
    } finally {
      vessel.metadataLoading = false;
    }
  }

  function selectVessel(vessel) {
    selectedMmsi = vessel.mmsi;
    updateTrail();
    updateWatchButton();
    renderSelected(vessel);
    loadMetadata(vessel);
  }

  function normalizeFeature(feature) {
    const p = feature?.properties || {};
    const coords = feature?.geometry?.coordinates || [];
    const lon = finite(coords[0]);
    const lat = finite(coords[1]);
    const mmsi = feature?.mmsi ?? p.mmsi;
    if (!mmsi || !validCoord(lat, lon)) return null;
    const rawSpeed = finite(p.sog);
    const speed = rawSpeed === 102.3 ? null : rawSpeed;
    const rawCourse = finite(p.cog);
    const rawHeading = finite(p.heading);
    const timestamp = finite(p.timestampExternal);
    return {
      mmsi: String(mmsi), latitude: lat, longitude: lon,
      name: `MMSI ${mmsi}`, speed,
      course: rawCourse === 360 ? null : angle(rawCourse),
      heading: rawHeading === 511 ? null : angle(rawHeading),
      navStatus: navStatus(p.navStat),
      destination: "—", category: "other", shipTypeCode: null,
      timestamp, source: "digitraffic", metadataLoaded: false
    };
  }

  function upsert(vessel) {
    const previous = vessels.get(vessel.mmsi);
    if (previous?.timestamp && vessel.timestamp && vessel.timestamp < previous.timestamp) return;
    vessels.set(vessel.mmsi, { ...previous, ...vessel, lastUpdate: vessel.timestamp ?? Date.now() });
    const history = tracks.get(vessel.mmsi) || [];
    const last = history[history.length - 1];
    if (!last || last[0] !== vessel.longitude || last[1] !== vessel.latitude) {
      history.push([vessel.longitude, vessel.latitude]);
      if (history.length > TRACK_LIMIT) history.shift();
    }
    tracks.set(vessel.mmsi, history);
  }

  function searchRadius() {
    const center = map.getCenter();
    const ne = map.getBounds().getNorthEast();
    const rad = Math.PI / 180;
    const dLat = (ne.lat - center.lat) * rad;
    const dLon = (ne.lng - center.lng) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(center.lat * rad) * Math.cos(ne.lat * rad) * Math.sin(dLon / 2) ** 2;
    const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.max(10, Math.min(250, Math.ceil(distanceKm * 1.2)));
  }

  async function fetchVessels(force = false) {
    if (!enabled || !endpoint || !map || fetching) return;
    const center = map.getCenter();
    const radius = searchRadius();
    if (map.getZoom() < 3) {
      setStatus(t("قرّب الخريطة للبحث عن السفن ضمن تغطية Digitraffic الإقليمية في فنلندا وبحر البلطيق.", "Zoom in to search within Digitraffic's regional Finland/Baltic coverage."), "notice");
      return;
    }
    const key = [center.lat.toFixed(2), center.lng.toFixed(2), radius].join(":");
    if (!force && key === lastFetchKey && Date.now() - lastFetchAt < POLL_MS) return;
    lastFetchKey = key;
    fetching = true;
    if (abortController) abortController.abort();
    abortController = new AbortController();
    setStatus(t("جارٍ تحميل مواقع السفن من Digitraffic…", "Loading vessel positions from Digitraffic…"), "loading");
    try {
      const url = new URL(endpoint, window.location.href);
      url.searchParams.set("lat", center.lat.toFixed(3));
      url.searchParams.set("lon", center.lng.toFixed(3));
      url.searchParams.set("radius", String(radius));
      const response = await fetch(url, { signal: abortController.signal, headers: { accept: "application/json" } });
      if (!response.ok) throw new Error(`AIS proxy HTTP ${response.status}`);
      const payload = await response.json();
      const features = payload.data?.features ?? payload.features;
      if (!Array.isArray(features)) throw new Error("Invalid Digitraffic FeatureCollection");
      const previous = vessels;
      vessels = new Map();
      for (const feature of features) {
        const vessel = normalizeFeature(feature);
        if (!vessel) continue;
        const old = previous.get(vessel.mmsi);
        if (old?.metadataLoaded) Object.assign(vessel, {
          name: old.name, destination: old.destination, shipTypeCode: old.shipTypeCode,
          category: old.category, imo: old.imo, callSign: old.callSign, draught: old.draught,
          metadataLoaded: true
        });
        upsert(vessel);
      }
      for (const [mmsi, vessel] of vessels) {
        if (Date.now() - vessel.lastUpdate > STALE_MS) vessels.delete(mmsi);
      }
      for (const mmsi of tracks.keys()) {
        if (!vessels.has(mmsi) && mmsi !== selectedMmsi) tracks.delete(mmsi);
      }
      refreshSource();
      lastFetchAt = Date.now();
      setStatus(vessels.size
        ? t(`تم تحديث ${vessels.size} سفينة من Digitraffic · فنلندا وبحر البلطيق`, `Updated ${vessels.size} vessels from Digitraffic · Finland/Baltic Sea`)
        : t("لا توجد سفن في هذا النطاق. تغطية Digitraffic تتركز في فنلندا وبحر البلطيق.", "No vessels in this area. Digitraffic coverage is focused on Finland and the Baltic Sea."),
        vessels.size ? "success" : "notice");
    } catch (error) {
      if (error.name !== "AbortError") {
        console.warn("Digitraffic AIS request failed:", error);
        setStatus(t("تعذر تحميل بيانات Digitraffic حالياً.", "Digitraffic data is temporarily unavailable."), "error");
      }
    } finally {
      fetching = false;
    }
  }

  function scheduleFetch() {
    clearTimeout(debounce);
    debounce = setTimeout(() => fetchVessels(false), 1200);
  }

  function installControls() {
    const select = document.getElementById("ais-vessel-filter");
    if (select && select.dataset.bound !== "true") {
      select.dataset.bound = "true";
      select.addEventListener("change", () => { filter = select.value || "all"; refreshSource(); });
    }
    const button = document.getElementById("vessel-watch-toggle");
    if (button && button.dataset.bound !== "true") {
      button.dataset.bound = "true";
      button.addEventListener("click", () => {
        if (!selectedMmsi) return;
        if (watchlist.has(selectedMmsi)) watchlist.delete(selectedMmsi);
        else watchlist.add(selectedMmsi);
        try { localStorage.setItem(WATCHLIST_KEY, JSON.stringify([...watchlist])); } catch (_) {}
        refreshSource();
      });
    }
  }

  function activate() {
    if (!ensureMap()) return;
    installControls();
    map.off("moveend", scheduleFetch);
    map.on("moveend", scheduleFetch);
    if (!endpoint) {
      setStatus(t("لم يتم ضبط عنوان Digitraffic Worker.", "Digitraffic Worker URL is not configured."), "error");
      return;
    }
    fetchVessels(true);
    clearInterval(timer);
    timer = setInterval(() => fetchVessels(true), POLL_MS);
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    installControls();
    if (!ensureMap()) {
      window.addEventListener("sea:map-ready", activate, { once: true });
      window.addEventListener("sea:map-style-ready", activate);
      return;
    }
    activate();
  }

  function disable() {
    enabled = false;
    clearTimeout(debounce);
    clearInterval(timer);
    if (abortController) abortController.abort();
    abortController = null;
    fetching = false;
    if (map) {
      map.off("moveend", scheduleFetch);
      [LAYER_ID, CLUSTER_ID, CLUSTER_COUNT_ID, TRAIL_LAYER_ID].forEach(id => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
      });
    }
    setStatus(t("تم إيقاف تحديث بيانات السفن.", "Vessel updates paused."), "notice");
  }

  function onToggle(event) {
    if (event.detail?.enabled) {
      if (ensureMap()) [LAYER_ID, CLUSTER_ID, CLUSTER_COUNT_ID, TRAIL_LAYER_ID].forEach(id => {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "visible");
      });
      enable();
    } else disable();
  }

  window.addEventListener("sea:map-ready", () => { if (enabled) activate(); });
  window.addEventListener("sea:map-style-ready", () => { if (enabled) activate(); });
  window.addEventListener("sea:vessel-layer-toggle", onToggle);

  window.SEA_AIS = {
    enable, disable,
    get mode() { return endpoint ? "digitraffic" : "unconfigured"; },
    get count() { return vessels.size; },
    get connected() { return enabled && Boolean(endpoint); },
    get vessels() { return [...vessels.values()]; },
    get watchlist() { return [...watchlist]; },
    filter(value) { filter = value || "all"; const select = document.getElementById("ais-vessel-filter"); if (select) select.value = filter; refreshSource(); },
    showTrail(mmsi) { selectedMmsi = String(mmsi); updateTrail(); }
  };
})();
