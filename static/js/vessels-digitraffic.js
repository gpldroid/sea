/* SEA — Digitraffic Marine AIS vessel tracking.
 * Digitraffic AIS coverage is regional (Finnish waterways / Baltic Sea), not global.
 */
(() => {
  "use strict";

  const config = window.SEA_CONFIG || {};
  const endpoint = String(config.digitrafficProxyUrl || "").trim();
  const ar = (document.documentElement.lang || config.language || "ar").startsWith("ar");
  const t = (a, e) => ar ? a : e;
  const STALE_AFTER_MS = 30 * 60 * 1000;
  const POLL_INTERVAL_MS = 60000;
  const BOUNDS_DEBOUNCE_MS = 1200;
  const SOURCE_ID = "sea-ais-vessels";
  const LAYER_ID = "sea-ais-vessel-icons";
  const CLUSTER_LAYER_ID = "sea-ais-cluster-circles";
  const CLUSTER_COUNT_LAYER_ID = "sea-ais-cluster-count";
  const TRAIL_SOURCE_ID = "sea-ais-vessel-trail";
  const TRAIL_LAYER_ID = "sea-ais-vessel-trail-line";
  const WATCHLIST_KEY = "sea:ais:watchlist:v1";
  const TRACK_LIMIT = 20;

  let map = null;
  let enabled = false;
  let vessels = new Map();
  let tracks = new Map();
  let watchlist = readWatchlist();
  let selectedMmsi = null;
  let vesselFilter = "all";
  let pollTimer = null;
  let boundsTimer = null;
  let controller = null;
  let lastRequestKey = "";
  let lastFetchedAt = 0;
  let inFlight = false;

  const finite = value => value === null || value === undefined || value === "" ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
  const validCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const normalizeAngle = value => Number.isFinite(value) && value >= 0 && value < 360 ? value : null;
  const typeCategory = value => {
    const s = String(value || "").toLowerCase();
    const n = Number(value);
    if ((n >= 80 && n <= 89) || /tanker|oil|chemical|gas/.test(s)) return "tanker";
    if (n === 30 || /fish/.test(s)) return "fishing";
    if (n === 36 || n === 37 || /yacht|pleasure|sail/.test(s)) return "yacht";
    if ((n >= 60 && n <= 69) || /passenger|ferry|cruise/.test(s)) return "passenger";
    if ((n >= 70 && n <= 79) || /cargo|container|bulk/.test(s)) return "cargo";
    return "other";
  };

  function readWatchlist() {
    try {
      const value = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || "[]");
      return new Set(Array.isArray(value) ? value.map(String) : []);
    } catch (_) { return new Set(); }
  }

  function setStatus(message, state = "notice") {
    const node = document.getElementById("ais-status");
    if (node) {
      node.textContent = message;
      node.dataset.state = state;
    }
    const dot = document.getElementById("ais-connection-dot");
    if (dot) dot.dataset.state = state;
  }

  function navStatus(value) {
    const labels = ar
      ? ["تحت المحرك", "راسية", "ليست تحت القيادة", "قدرتها محدودة", "مقيدة بالغاطس", "مربوطة", "جانحة", "في الصيد", "تحت الشراع"]
      : ["Under way using engine", "At anchor", "Not under command", "Restricted manoeuvrability", "Constrained by draught", "Moored", "Aground", "Engaged in fishing", "Under sail"];
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n < labels.length ? labels[n] : t("غير معروف", "Unknown");
  }

  function ensureMap() {
    const api = window.SEA_MAP_API;
    if (!api?.map) return false;
    map = api.map;
    if (!map.isStyleLoaded()) return false;

    if (!map.getSource(SOURCE_ID)) map.addSource(SOURCE_ID, {
      type: "geojson", data: { type: "FeatureCollection", features: [] },
      cluster: true, clusterRadius: 54, clusterMaxZoom: 9, clusterMinPoints: 2
    });
    if (!map.getSource(TRAIL_SOURCE_ID)) map.addSource(TRAIL_SOURCE_ID, {
      type: "geojson", data: { type: "FeatureCollection", features: [] }
    });
    if (!map.getLayer(TRAIL_LAYER_ID)) map.addLayer({
      id: TRAIL_LAYER_ID, type: "line", source: TRAIL_SOURCE_ID,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffd166", "line-width": 3, "line-opacity": 0.9, "line-dasharray": [2, 1.5] }
    });
    if (!map.getLayer(CLUSTER_LAYER_ID)) map.addLayer({
      id: CLUSTER_LAYER_ID, type: "circle", source: SOURCE_ID, filter: ["has", "point_count"],
      paint: {
        "circle-color": ["step", ["get", "point_count"], "#2389ad", 10, "#1caa91", 30, "#e3a83d", 75, "#dc6654"],
        "circle-radius": ["step", ["get", "point_count"], 17, 10, 21, 30, 26, 75, 31],
        "circle-opacity": 0.9, "circle-stroke-width": 2, "circle-stroke-color": "#eaf8fa"
      }
    });
    if (!map.getLayer(CLUSTER_COUNT_LAYER_ID)) map.addLayer({
      id: CLUSTER_COUNT_LAYER_ID, type: "symbol", source: SOURCE_ID, filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"] },
      paint: { "text-color": "#fff", "text-halo-color": "#12313d", "text-halo-width": 0.8 }
    });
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
      if (!feature) return;
      const vessel = vessels.get(String(feature.properties.mmsi));
      if (vessel) selectVessel(vessel);
    });
    map.on("click", CLUSTER_LAYER_ID, async event => {
      const feature = event.features?.[0];
      if (!feature) return;
      try {
        const zoom = await map.getSource(SOURCE_ID).getClusterExpansionZoom(Number(feature.properties.cluster_id));
        map.easeTo({ center: feature.geometry.coordinates, zoom: Math.min(zoom, 18), duration: 450 });
      } catch (error) { console.warn("AIS cluster expansion failed:", error); }
    });
    refreshSource();
    return true;
  }

  function refreshSource() {
    if (!map?.getSource(SOURCE_ID)) return;
    const visible = [...vessels.values()].filter(v => vesselFilter === "all" || v.category === vesselFilter);
    const features = visible.map(v => ({
      type: "Feature", id: v.mmsi,
      geometry: { type: "Point", coordinates: [v.longitude, v.latitude] },
      properties: { mmsi: v.mmsi, name: v.name, category: v.category, course: v.course, heading: v.heading, watched: watchlist.has(v.mmsi) }
    }));
    map.getSource(SOURCE_ID).setData({ type: "FeatureCollection", features });
    const count = document.getElementById("ais-vessel-count");
    if (count) count.textContent = String(visible.length);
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

  function selectVessel(vessel) {
    selectedMmsi = vessel.mmsi;
    updateTrail();
    updateWatchButton();
    const data = {
      ...vessel,
      type: vessel.category,
      heading: vessel.heading == null ? "—" : Math.round(vessel.heading) + "°",
      course: vessel.course == null ? "—" : Math.round(vessel.course) + "°",
      navStatus: vessel.navStatus || t("غير معروف", "Unknown"),
      lastUpdated: vessel.timestamp ? new Date(vessel.timestamp).toLocaleString(ar ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : "—"
    };
    window.SEA_MAP_API?.selectVessel?.(data, vessel.latitude, vessel.longitude);
  }

  function normalizeFeature(feature) {
    const p = feature?.properties || {};
    const coordinates = feature?.geometry?.coordinates || [];
    const lon = finite(coordinates[0] ?? p.lon ?? p.longitude);
    const lat = finite(coordinates[1] ?? p.lat ?? p.latitude);
    const mmsi = feature?.mmsi ?? p.mmsi ?? p.MMSI ?? p.userId ?? p.UserID;
    if (!mmsi || !validCoord(lat, lon)) return null;

    let timestamp = finite(p.timestampExternal ?? p.timestamp ?? p.time ?? p.lastUpdate);
    if (timestamp !== null && timestamp < 1e12) timestamp *= 1000;
    const headingValue = finite(p.heading ?? p.trueHeading);
    const courseValue = finite(p.cog ?? p.course);
    const rawSpeed = finite(p.sog ?? p.speed);\n    const speedValue = rawSpeed === 102.3 ? null : rawSpeed;
    const shipType = p.type ?? p.shipType ?? p.shipTypeCode;
    return {
      mmsi: String(mmsi), latitude: lat, longitude: lon,
      name: p.name ?? p.shipName ?? p.vesselName ?? `MMSI ${mmsi}`,
      speed: speedValue, course: normalizeAngle(courseValue),
      heading: normalizeAngle(headingValue), navStatus: navStatus(p.navStat ?? p.navStatus),
      destination: p.destination || "—", category: typeCategory(shipType),
      shipTypeCode: shipType ?? null, timestamp, source: "digitraffic"
    };
  }

  function upsert(vessel) {
    const previous = vessels.get(vessel.mmsi);
    if (previous?.timestamp && vessel.timestamp && vessel.timestamp < previous.timestamp) return;
    const next = { ...previous, ...vessel, lastUpdate: Date.now() };
    vessels.set(vessel.mmsi, next);
    const history = tracks.get(vessel.mmsi) || [];
    const last = history[history.length - 1];
    if (!last || last[0] !== vessel.longitude || last[1] !== vessel.latitude) {
      history.push([vessel.longitude, vessel.latitude]);
      if (history.length > TRACK_LIMIT) history.shift();
    }
    tracks.set(vessel.mmsi, history);
  }

  function getSearchRadius() {
    const bounds = map.getBounds();
    const center = bounds.getCenter();
    const north = maplibregl.MercatorCoordinate.fromLngLat([center.lng, bounds.getNorth()]);
    const south = maplibregl.MercatorCoordinate.fromLngLat([center.lng, bounds.getSouth()]);
    const east = maplibregl.MercatorCoordinate.fromLngLat([bounds.getEast(), center.lat]);
    const west = maplibregl.MercatorCoordinate.fromLngLat([bounds.getWest(), center.lat]);
    const latKm = Math.abs(north.y - south.y) * 40075016.686 / 1000;
    const lonKm = Math.abs(east.x - west.x) * 40075016.686 / 1000;
    return Math.max(10, Math.min(250, Math.ceil(Math.hypot(latKm, lonKm) / 2)));
  }

  async function fetchVessels(force = false) {
    if (!enabled || !endpoint || !map || inFlight) return;
    const center = map.getCenter();
    const radius = getSearchRadius();
    if (radius >= 250 && map.getZoom() < 3) {
      setStatus(t("قرّب الخريطة للبحث عن السفن ضمن نطاق تغطية Digitraffic في فنلندا وبحر البلطيق.", "Zoom in to search vessels within Digitraffic's Finland/Baltic Sea coverage."), "notice");
      return;
    }
    const key = [center.lat.toFixed(2), center.lng.toFixed(2), radius].join(":");
    if (!force && key === lastRequestKey && Date.now() - lastFetchedAt < POLL_INTERVAL_MS) return;
    lastRequestKey = key;
    inFlight = true;
    if (controller) controller.abort();
    controller = new AbortController();
    setStatus(t("جارٍ تحميل مواقع السفن من Digitraffic…", "Loading vessel positions from Digitraffic…"), "loading");
    try {
      const url = new URL(endpoint, window.location.href);
      url.searchParams.set("lat", center.lat.toFixed(3));
      url.searchParams.set("lon", center.lng.toFixed(3));
      url.searchParams.set("radius", String(radius));
      const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
      if (!response.ok) throw new Error("AIS proxy returned HTTP " + response.status);
      const payload = await response.json();
      const collection = payload.data || payload;
      if (!Array.isArray(collection.features)) throw new Error("Invalid Digitraffic GeoJSON response");
      const next = new Map();
      for (const feature of collection.features) {
        const vessel = normalizeFeature(feature);
        if (vessel) next.set(vessel.mmsi, vessel);
      }
      for (const [mmsi, vessel] of next) upsert(vessel);
      const cutoff = Date.now() - STALE_AFTER_MS;
      for (const [mmsi, vessel] of vessels) {
        if (vessel.source === "digitraffic" && vessel.lastUpdate < cutoff) vessels.delete(mmsi);
      }
      refreshSource();
      lastFetchedAt = Date.now();
      const count = next.size;
      setStatus(count
        ? t(`تم تحديث ${count} سفينة من Digitraffic · تغطية فنلندا وبحر البلطيق`, `Updated ${count} vessels from Digitraffic · Finland/Baltic coverage`)
        : t("لا توجد سفن ضمن هذا النطاق. Digitraffic يغطي أساساً فنلندا وبحر البلطيق.", "No vessels in this area. Digitraffic primarily covers Finland and the Baltic Sea."), count ? "success" : "notice");
    } catch (error) {
      if (error.name !== "AbortError") {
        console.warn("Digitraffic AIS request failed:", error);
        setStatus(t("تعذر تحميل بيانات Digitraffic حالياً.", "Digitraffic data is temporarily unavailable."), "error");
      }
    } finally {
      inFlight = false;
    }
  }

  function scheduleFetch(force = false) {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => fetchVessels(force), BOUNDS_DEBOUNCE_MS);
  }

  function installControls() {
    const select = document.getElementById("ais-vessel-filter");
    if (select && select.dataset.bound !== "true") {
      select.dataset.bound = "true";
      select.addEventListener("change", () => { vesselFilter = select.value || "all"; refreshSource(); });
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
    clearInterval(pollTimer);
    pollTimer = setInterval(() => fetchVessels(true), POLL_INTERVAL_MS);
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
    clearTimeout(boundsTimer);
    clearInterval(pollTimer);
    if (controller) controller.abort();
    controller = null;
    inFlight = false;
    if (map) map.off("moveend", scheduleFetch);
    setStatus(t("تم إيقاف تحديث بيانات السفن.", "Vessel data updates paused."), "notice");
  }

  function onToggle(event) {
    if (event.detail?.enabled) {
      if (ensureMap()) [LAYER_ID, CLUSTER_LAYER_ID, CLUSTER_COUNT_LAYER_ID, TRAIL_LAYER_ID].forEach(id => {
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
    filter(category) { vesselFilter = category || "all"; const select = document.getElementById("ais-vessel-filter"); if (select) select.value = vesselFilter; refreshSource(); },
    showTrail(mmsi) { selectedMmsi = String(mmsi); updateTrail(); }
  };
})();
