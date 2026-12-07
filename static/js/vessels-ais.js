/* SEA — Live AIS vessel tracking
 * Set AIS_API_KEY below to your aisstream.io key.
 * Browser-side keys are visible to visitors; use a server-side WebSocket relay for production.
 */
(() => {
  "use strict";

  const AIS_API_KEY = ""; // Direct mode only; keep blank when using a Worker proxy.
  const AIS_ENDPOINT = "wss://stream.aisstream.io/v0/stream";
  const config = window.SEA_CONFIG || {};
  const AIS_PROXY_URL = String(config.aisProxyUrl || "").trim();
  const STREAM_ENDPOINT = AIS_PROXY_URL || AIS_ENDPOINT;
  const MOCK_DEMO_MODE = !AIS_API_KEY.trim() && !AIS_PROXY_URL; // Demo only when neither key nor proxy is configured.
  const STALE_AFTER_MS = 15 * 60 * 1000;
  const CLEANUP_EVERY_MS = 60 * 1000;
  const BOUNDS_DEBOUNCE_MS = 900;
  const MAX_MOCK_VESSELS = 34;
  const CLUSTER_SOURCE_ID = "sea-ais-vessels";
  const CLUSTER_LAYER_ID = "sea-ais-clusters";
  const CLUSTER_COUNT_LAYER_ID = "sea-ais-cluster-count";
  const TRAIL_SOURCE_ID = "sea-ais-vessel-trail";
  const TRAIL_LAYER_ID = "sea-ais-vessel-trail-line";
  const WATCHLIST_KEY = "sea:ais:watchlist:v1";
  const TRACK_LIMIT = 20;
  let selectedMmsi = null;
  let vesselFilter = "all";
  let watchlist = readWatchlist();
  const tracks = new Map();

  const ar = (document.documentElement.lang || config.language || "ar").startsWith("ar");
  const t = (a, e) => ar ? a : e;
  const mapApi = () => window.SEA_MAP_API;
  let map = null;
  let socket = null;
  let enabled = false;
  let connected = false;
  let reconnectTimer = null;
  let boundsTimer = null;
  let cleanupTimer = null;
  let mockTimer = null;
  let mockFrame = null;
  let lastBoundsKey = "";
  let reconnectDelay = 2500;
  const vessels = new Map();

  const sourceId = "sea-ais-vessels";
  const layerId = "sea-ais-vessel-icons";
  const typeColor = ["match", ["get", "category"],
    "tanker", "#f08b45",
    "fishing", "#e4c64d",
    "passenger", "#64c9e8",
    "yacht", "#c49bff",
    "cargo", "#5bd6c4",
    "#b4c3cc"
  ];

  const normalizeType = (value) => {
    const n = Number(value);
    const s = String(value || "").toLowerCase();
    if ((n >= 80 && n <= 89) || /tanker|oil|chemical|gas|ناقلة/.test(s)) return "tanker";
    if (n === 30 || /fish|صيد/.test(s)) return "fishing";
    if (n === 36 || n === 37 || /yacht|pleasure|sail|يخت/.test(s)) return "yacht";
    if ((n >= 60 && n <= 69) || /passenger|ferry|cruise|ركاب/.test(s)) return "passenger";
    if ((n >= 70 && n <= 79) || /cargo|container|حاويات|شحن/.test(s)) return "cargo";
    return "other";
  };

  const typeLabel = (category) => ({
    cargo: t("شحن", "Cargo"),
    tanker: t("ناقلة", "Tanker"),
    fishing: t("صيد", "Fishing"),
    yacht: t("يخت", "Yacht"),
    passenger: t("ركاب", "Passenger"),
    other: t("أخرى", "Other")
  })[category] || t("أخرى", "Other");

  const validCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const finite = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
  const normalizeAngle = (v) => Number.isFinite(v) && v >= 0 && v < 360 ? v : null;
  const timeLabel = (timestamp) => timestamp ? new Date(timestamp).toLocaleString(ar ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : "—";

  function ensureMap() {
    const api = mapApi();
    if (!api || !api.map) return false;
    map = api.map;
    if (!map.isStyleLoaded()) return false;
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterRadius: 54,
        clusterMaxZoom: 9,
        clusterMinPoints: 2
      });
    }
    if (!map.getSource(TRAIL_SOURCE_ID)) {
      map.addSource(TRAIL_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] }
      });
    }
    if (!map.getLayer(TRAIL_LAYER_ID)) {
      map.addLayer({
        id: TRAIL_LAYER_ID, type: "line", source: TRAIL_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffd166", "line-width": 3, "line-opacity": 0.9, "line-dasharray": [2, 1.5] }
      });
    }
    if (!map.getLayer("sea-ais-cluster-circles")) {
      map.addLayer({
        id: "sea-ais-cluster-circles", type: "circle", source: sourceId,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": ["step", ["get", "point_count"], "#2389ad", 10, "#1caa91", 30, "#e3a83d", 75, "#dc6654"],
          "circle-radius": ["step", ["get", "point_count"], 17, 10, 21, 30, 26, 75, 31],
          "circle-opacity": 0.9, "circle-stroke-width": 2, "circle-stroke-color": "#eaf8fa"
        }
      });
      map.addLayer({
        id: CLUSTER_COUNT_LAYER_ID, type: "symbol", source: sourceId,
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"], "text-allow-overlap": true },
        paint: { "text-color": "#ffffff", "text-halo-color": "#12313d", "text-halo-width": 0.8 }
      });
      map.on("click", "sea-ais-cluster-circles", async (event) => {
        const feature = event.features && event.features[0];
        if (!feature) return;
        const source = map.getSource(sourceId);
        try {
          const zoom = await source.getClusterExpansionZoom(Number(feature.properties.cluster_id));
          map.easeTo({ center: feature.geometry.coordinates, zoom: Math.min(zoom, 18), duration: 450 });
        } catch (error) { console.warn("Cluster expansion failed:", error); }
      });
      map.on("mouseenter", "sea-ais-cluster-circles", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "sea-ais-cluster-circles", () => { map.getCanvas().style.cursor = ""; });
    }
    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId, type: "symbol", source: sourceId,
        filter: ["!", ["has", "point_count"]],
        layout: {
          "text-field": "▲", "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 2, 11, 6, 16, 11, 21],
          "text-allow-overlap": true, "text-ignore-placement": true,
          "text-rotation-alignment": "map",
          "text-rotate": ["coalesce", ["get", "course"], ["get", "heading"], 0]
        },
        paint: {
          "text-color": ["case", ["==", ["get", "watched"], true], "#ffd166", typeColor],
          "text-halo-color": "#07141d", "text-halo-width": 1.3
        }
      });
      map.on("click", layerId, (event) => {
        const feature = event.features && event.features[0];
        if (!feature) return;
        const v = vessels.get(String(feature.properties.mmsi));
        if (v) selectVessel(v);
      });
      map.on("mouseenter", layerId, () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", layerId, () => { map.getCanvas().style.cursor = ""; });
    }
    refreshSource();
    return true;
  }

  function refreshSource() {
    if (!map || !map.getSource(sourceId)) return;
    const visible = Array.from(vessels.values()).filter(v => vesselFilter === "all" || v.category === vesselFilter);
    const features = visible.map(v => ({
      type: "Feature", id: v.mmsi,
      geometry: { type: "Point", coordinates: [v.longitude, v.latitude] },
      properties: {
        mmsi: v.mmsi, name: v.name, category: v.category,
        course: v.course, heading: v.heading, watched: watchlist.has(String(v.mmsi))
      }
    }));
    map.getSource(sourceId).setData({ type: "FeatureCollection", features });
    const count = document.getElementById("ais-vessel-count");
    if (count) count.textContent = String(visible.length);
    updateWatchButton();
    updateTrailSource();
  }

  function selectVessel(v) {
    selectedMmsi = String(v.mmsi);
    updateTrailSource();
    updateWatchButton();
    const data = {
      ...v,
      latitude: v.latitude,
      longitude: v.longitude,
      speed: v.speed == null ? null : Number(v.speed.toFixed(1)),
      type: typeLabel(v.category),
      category: v.category,
      heading: v.heading == null ? "—" : Math.round(v.heading) + "°",
      course: v.course == null ? "—" : Math.round(v.course) + "°",
      navStatus: v.navStatus || t("غير معروف", "Unknown"),
      lastUpdated: timeLabel(v.lastUpdate)
    };
    if (mapApi()?.selectVessel) mapApi().selectVessel(data, v.latitude, v.longitude);
    else window.dispatchEvent(new CustomEvent("sea:vessel-feature-click", { detail: { ...data, latitude: v.latitude, longitude: v.longitude } }));
  }

  function upsert(vessel) {
    if (!vessel || !vessel.mmsi || !validCoord(vessel.latitude, vessel.longitude)) return;
    const key = String(vessel.mmsi);
    const previous = vessels.get(key) || {};
    const next = {
      ...previous, ...vessel, mmsi: key,
      category: vessel.category || previous.category || "other",
      lastUpdate: Date.now()
    };
    vessels.set(key, next);
    if (Number.isFinite(next.latitude) && Number.isFinite(next.longitude)) {
      let history = tracks.get(key);
      if (!history) { history = []; tracks.set(key, history); }
      const last = history[history.length - 1];
      if (!last || last[0] !== next.longitude || last[1] !== next.latitude) {
        history.push([next.longitude, next.latitude]);
        if (history.length > TRACK_LIMIT) history.splice(0, history.length - TRACK_LIMIT);
      }
    }
    refreshSource();
  }

  function readWatchlist() {
    try {
      const values = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || "[]");
      return new Set(Array.isArray(values) ? values.map(String) : []);
    } catch (_) { return new Set(); }
  }

  function persistWatchlist() {
    try { localStorage.setItem(WATCHLIST_KEY, JSON.stringify(Array.from(watchlist))); }
    catch (error) { console.warn("Could not save AIS watchlist:", error); }
  }

  function updateWatchButton() {
    const button = document.getElementById("vessel-watch-toggle");
    if (!button) return;
    const watching = selectedMmsi && watchlist.has(String(selectedMmsi));
    button.textContent = watching ? t("★ إلغاء متابعة السفينة", "★ Stop following") : t("☆ متابعة السفينة", "☆ Follow vessel");
    button.setAttribute("aria-pressed", String(Boolean(watching)));
    button.classList.toggle("is-watching", Boolean(watching));
    button.disabled = !selectedMmsi;
  }

  function toggleWatchlist() {
    if (!selectedMmsi) return;
    const key = String(selectedMmsi);
    if (watchlist.has(key)) watchlist.delete(key);
    else watchlist.add(key);
    persistWatchlist();
    refreshSource();
  }

  function updateTrailSource() {
    if (!map || !map.getSource(TRAIL_SOURCE_ID)) return;
    const history = selectedMmsi ? tracks.get(String(selectedMmsi)) || [] : [];
    const features = history.length > 1 ? [{
      type: "Feature", properties: { mmsi: selectedMmsi },
      geometry: { type: "LineString", coordinates: history }
    }] : [];
    map.getSource(TRAIL_SOURCE_ID).setData({ type: "FeatureCollection", features });
  }

  function installFilterControl() {
    const select = document.getElementById("ais-vessel-filter");
    if (!select || select.dataset.bound === "true") return;
    select.dataset.bound = "true";
    select.addEventListener("change", () => {
      vesselFilter = select.value || "all";
      refreshSource();
    });
  }

  function parseAIS(message) {
    const type = message.MessageType;
    const meta = message.MetaData || {};
    const mmsi = meta.MMSI ?? message.UserID;
    if (!mmsi) return;
    if (type === "PositionReport" || message.Message?.PositionReport) {
      const p = message.Message?.PositionReport || message.Message;
      const lat = finite(p.Latitude ?? meta.latitude);
      const lon = finite(p.Longitude ?? meta.longitude);
      if (!validCoord(lat, lon)) return;
      const previous = vessels.get(String(mmsi)) || {};
      upsert({
        mmsi, latitude: lat, longitude: lon,
        name: meta.ShipName || previous.name || t("سفينة بدون اسم", "Unnamed vessel"),
        speed: finite(p.Sog ?? p.SpeedOverGround) ?? previous.speed ?? null,
        course: normalizeAngle(finite(p.Cog ?? p.CourseOverGround)),
        heading: normalizeAngle(finite(p.TrueHeading ?? p.Heading)),
        navStatus: navStatus(p.NavigationalStatus),
        category: previous.category || "other",
        destination: previous.destination || "—"
      });
    } else if (type === "ShipStaticData" || message.Message?.ShipStaticData) {
      const s = message.Message?.ShipStaticData || message.Message;
      const previous = vessels.get(String(mmsi)) || {};
      upsert({
        ...previous,
        mmsi,
        latitude: previous.latitude ?? finite(meta.latitude),
        longitude: previous.longitude ?? finite(meta.longitude),
        name: s.Name || meta.ShipName || previous.name || t("سفينة بدون اسم", "Unnamed vessel"),
        destination: s.Destination || previous.destination || "—",
        category: normalizeType(s.Type ?? s.ShipType),
        shipTypeCode: s.Type ?? s.ShipType ?? null
      });
    }
  }

  function navStatus(value) {
    const statuses = ar
      ? ["تحت المحرك", "راسية", "ليست تحت القيادة", "قدرتها محدودة", "مقيدة بالغاطس", "مربوطة", "جانحة", "في الصيد", "تحت الشراع"]
      : ["Under way using engine", "At anchor", "Not under command", "Restricted manoeuvrability", "Constrained by draught", "Moored", "Aground", "Engaged in fishing", "Under sail"];
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n < statuses.length ? statuses[n] : t("غير معروف", "Unknown");
  }

  function currentBounds() {
    const b = map.getBounds();
    return [[
      [Math.max(-90, b.getSouth()), Math.max(-180, b.getWest())],
      [Math.min(90, b.getNorth()), Math.min(180, b.getEast())]
    ]];
  }

  function sendBounds() {
    if (!enabled || MOCK_DEMO_MODE || !socket || socket.readyState !== WebSocket.OPEN || !map) return;
    const bounds = currentBounds();
    const key = JSON.stringify(bounds.map(pair => pair.map(point => point.map(n => Number(n.toFixed(3))))));
    if (key === lastBoundsKey) return;
    lastBoundsKey = key;
    try {
      socket.send(JSON.stringify({
        APIKey: AIS_PROXY_URL ? "" : AIS_API_KEY.trim(),
        BoundingBoxes: bounds,
        FilterMessageTypes: ["PositionReport", "ShipStaticData"]
      }));
    } catch (error) {
      console.warn("AIS bounds update failed:", error);
    }
  }

  function scheduleBounds() {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(sendBounds, BOUNDS_DEBOUNCE_MS);
  }

  function connect() {
    if (!enabled || MOCK_DEMO_MODE) return;
    if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) return;
    clearTimeout(reconnectTimer);
    try {
      socket = new WebSocket(STREAM_ENDPOINT);
    } catch (error) {
      scheduleReconnect();
      return;
    }
    socket.addEventListener("open", () => {
      connected = true;
      reconnectDelay = 2500;
      lastBoundsKey = "";
      sendBounds();
      setStatus(t("اتصال AIS مباشر", "Live AIS connected"), "success");
    });
    socket.addEventListener("message", event => {
      try { parseAIS(JSON.parse(event.data)); }
      catch (error) { console.warn("Invalid AIS message:", error); }
    });
    socket.addEventListener("error", () => setStatus(t("حدث خطأ في اتصال AIS", "AIS connection error"), "error"));
    socket.addEventListener("close", () => {
      connected = false;
      if (enabled) {
        setStatus(t("انقطع الاتصال؛ جارٍ إعادة المحاولة…", "Connection lost; reconnecting…"), "notice");
        scheduleReconnect();
      }
    });
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    if (!enabled) return;
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.7, 30000);
  }

  function stopSocket() {
    clearTimeout(reconnectTimer);
    clearTimeout(boundsTimer);
    if (socket) {
      socket.onclose = null;
      try { socket.close(); } catch (_) {}
      socket = null;
    }
    connected = false;
  }

  function mockSeed() {
    if (!map) return;
    const b = map.getBounds();
    const west = b.getWest(), east = b.getEast(), south = b.getSouth(), north = b.getNorth();
    const width = Math.max(.08, Math.min(30, east - west));
    const height = Math.max(.08, Math.min(20, north - south));
    const names = ["ATLANTIC TRADER", "BLUE HORIZON", "NORTH STAR", "OCEAN SPIRIT", "TANGIER EXPRESS", "PACIFIC MERCHANT", "SEA FALCON", "MARINE QUEEN", "GOLDEN CURRENT", "CAPE VOYAGER"];
    const categories = ["cargo", "tanker", "fishing", "yacht"];
    const now = Date.now();
    for (let i = 0; i < MAX_MOCK_VESSELS; i++) {
      const mmsi = String(211000000 + i);
      const existing = vessels.get(mmsi);
      const lat = existing ? existing.latitude : Math.max(-80, Math.min(80, south + Math.random() * height));
      const lon = existing ? existing.longitude : Math.max(-175, Math.min(175, west + Math.random() * width));
      upsert({
        mmsi, latitude: lat, longitude: lon,
        name: names[i % names.length] + (i >= names.length ? " " + (Math.floor(i / names.length) + 1) : ""),
        speed: 4 + Math.random() * 14,
        course: Math.floor(Math.random() * 360),
        heading: Math.floor(Math.random() * 360),
        navStatus: t("تحت المحرك", "Under way using engine"),
        category: categories[i % categories.length],
        destination: ["CASABLANCA", "ALGECIRAS", "ROTTERDAM", "LISBON"][i % 4],
        lastUpdate: now,
        mock: true
      });
    }
    refreshSource();
  }

  function startMock() {
    stopMock();
    mockSeed();
    mockTimer = setInterval(() => {
      if (!enabled || !map) return;
      const b = map.getBounds();
      const south = b.getSouth(), north = b.getNorth(), west = b.getWest(), east = b.getEast();
      for (const v of vessels.values()) {
        if (!v.mock) continue;
        const angle = (v.course || 0) * Math.PI / 180;
        const distance = Math.max(.0002, .0012 * Math.pow(2, 5 - map.getZoom()));
        let lat = v.latitude + Math.cos(angle) * distance;
        let lon = v.longitude + Math.sin(angle) * distance / Math.max(.25, Math.cos(lat * Math.PI / 180));
        if (lat < south || lat > north || lon < west || lon > east) {
          lat = Math.max(south + .01, Math.min(north - .01, lat));
          lon = Math.max(west + .01, Math.min(east - .01, lon));
        }
        v.latitude = lat;
        v.longitude = lon;
        v.lastUpdate = Date.now();
        v.course = (v.course + (Math.random() - .5) * 3 + 360) % 360;
        v.heading = v.course;
      }
      refreshSource();
    }, 1800);
    setStatus(t("وضع تجريبي: سفن افتراضية متحركة", "Demo mode: simulated moving vessels"), "notice");
  }

  function stopMock() {
    clearInterval(mockTimer);
    mockTimer = null;
  }

  function cleanupStale() {
    const cutoff = Date.now() - STALE_AFTER_MS;
    let changed = false;
    for (const [mmsi, v] of vessels) {
      if (!v.mock && v.lastUpdate < cutoff) {
        vessels.delete(mmsi);
        changed = true;
      }
    }
    if (changed) {
      for (const key of Array.from(tracks.keys())) if (!vessels.has(key) && key !== selectedMmsi) tracks.delete(key);
      refreshSource();
    }
  }

  function setStatus(message, kind) {
    const node = document.getElementById("ais-status");
    if (node) {
      node.textContent = message;
      node.dataset.state = kind || "";
    }
    const dot = document.getElementById("ais-connection-dot");
    if (dot) dot.dataset.state = kind || "";
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    installFilterControl();
    const watchButton = document.getElementById("vessel-watch-toggle");
    if (watchButton && watchButton.dataset.bound !== "true") {
      watchButton.dataset.bound = "true";
      watchButton.addEventListener("click", toggleWatchlist);
    }
    if (!ensureMap()) {
      window.addEventListener("sea:map-ready", onMapReady, { once: true });
      window.addEventListener("sea:map-style-ready", onStyleReady);
      return;
    }
    activate();
  }

  function activate() {
    if (!ensureMap()) return;
    installFilterControl();
    const watchButton = document.getElementById("vessel-watch-toggle");
    if (watchButton && watchButton.dataset.bound !== "true") {
      watchButton.dataset.bound = "true";
      watchButton.addEventListener("click", toggleWatchlist);
    }
    map.off("moveend", scheduleBounds);
    map.on("moveend", scheduleBounds);
    map.on("resize", scheduleBounds);
    if (MOCK_DEMO_MODE) startMock();
    else {
      setStatus(t("جارٍ الاتصال بخدمة AIS…", "Connecting to AIS stream…"), "loading");
      connect();
    }
    clearInterval(cleanupTimer);
    cleanupTimer = setInterval(cleanupStale, CLEANUP_EVERY_MS);
  }

  function onMapReady() {
    if (enabled) activate();
  }

  function onStyleReady() {
    if (enabled) activate();
  }

  function disable() {
    enabled = false;
    stopSocket();
    stopMock();
    clearInterval(cleanupTimer);
    if (map) {
      map.off("moveend", scheduleBounds);
      map.off("resize", scheduleBounds);
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", "none");
      if (map.getLayer("sea-ais-cluster-circles")) map.setLayoutProperty("sea-ais-cluster-circles", "visibility", "none");
      if (map.getLayer(CLUSTER_COUNT_LAYER_ID)) map.setLayoutProperty(CLUSTER_COUNT_LAYER_ID, "visibility", "none");
      if (map.getLayer(TRAIL_LAYER_ID)) map.setLayoutProperty(TRAIL_LAYER_ID, "visibility", "none");
    }
    setStatus(t("تتبع السفن متوقف", "Vessel tracking paused"), "notice");
  }

  function onToggle(event) {
    if (event.detail?.enabled) {
      if (ensureMap()) {
        [layerId, "sea-ais-cluster-circles", CLUSTER_COUNT_LAYER_ID, TRAIL_LAYER_ID].forEach(id => {
          if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "visible");
        });
      }
      enable();
    } else disable();
  }

  window.addEventListener("sea:map-ready", onMapReady);
  window.addEventListener("sea:map-style-ready", () => {
    if (!enabled) return;
    activate();
    if (map && map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", "visible");
  });
  window.addEventListener("sea:vessel-layer-toggle", onToggle);

  window.SEA_AIS = {
    enable, disable,
    get mode() { return MOCK_DEMO_MODE ? "mock" : "live"; },
    get count() { return vessels.size; },
    get connected() { return connected; },
    get vessels() { return Array.from(vessels.values()); },
    get watchlist() { return Array.from(watchlist); },
    filter(category) { vesselFilter = category || "all"; const control = document.getElementById("ais-vessel-filter"); if (control) control.value = vesselFilter; refreshSource(); },
    showTrail(mmsi) { selectedMmsi = String(mmsi); updateTrailSource(); }
  };
})();
