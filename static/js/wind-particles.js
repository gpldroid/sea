(() => {
  "use strict";

  const GRID_SIZE = 6;
  const API_URL = "https://api.open-meteo.com/v1/forecast";
  const PARTICLE_COUNT = Math.min(2200, Math.max(800, Math.round((window.innerWidth * window.innerHeight) / 850)));
  const MAX_PARTICLE_AGE = 90;
  const FADE_ALPHA = 0.12;
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let map = null;
  let canvas = null;
  let ctx = null;
  let particles = [];
  let grid = null;
  let enabled = false;
  let moving = false;
  let frame = 0;
  let lastFrame = 0;
  let requestController = null;
  let refreshTimer = 0;
  let refreshDebounce = 0;
  let resizeObserver = null;
  let gridVersion = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const random = (min, max) => min + Math.random() * (max - min);

  function windColor(speed) {
    if (speed < 2) return "rgba(75, 166, 255, 0.72)";
    if (speed < 5) return "rgba(43, 205, 151, 0.78)";
    if (speed < 9) return "rgba(244, 211, 76, 0.84)";
    return "rgba(255, 91, 75, 0.9)";
  }

  function resizeCanvas() {
    if (!canvas || !map) return;
    const rect = map.getContainer().getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    seedParticles();
  }

  function seedParticles() {
    particles = Array.from({ length: PARTICLE_COUNT }, () => ({
      x: random(0, width),
      y: random(0, height),
      age: Math.floor(random(0, MAX_PARTICLE_AGE)),
      life: random(35, MAX_PARTICLE_AGE)
    }));
  }

  function viewportGridCoordinates() {
    const bounds = map.getBounds();
    let west = bounds.getWest();
    let east = bounds.getEast();
    const south = clamp(bounds.getSouth(), -84, 84);
    const north = clamp(bounds.getNorth(), -84, 84);

    if (east - west > 360) {
      west = map.getCenter().lng - 180;
      east = west + 360;
    }
    const lats = [];
    const lngs = [];
    for (let row = 0; row < GRID_SIZE; row++) {
      const f = row / (GRID_SIZE - 1);
      lats.push(north - f * (north - south));
    }
    for (let col = 0; col < GRID_SIZE; col++) {
      const f = col / (GRID_SIZE - 1);
      lngs.push(west + f * (east - west));
    }
    const points = [];
    for (let row = 0; row < GRID_SIZE; row++) {
      for (let col = 0; col < GRID_SIZE; col++) {
        points.push({ latitude: lats[row], longitude: lngs[col] });
      }
    }
    return { lats, lngs, points };
  }

  function nearestTimeIndex(times) {
    if (!Array.isArray(times) || !times.length) return 0;
    const now = Date.now();
    let best = 0;
    let delta = Infinity;
    times.forEach((time, index) => {
      const stamp = Date.parse(time);
      if (!Number.isFinite(stamp)) return;
      const distance = Math.abs(stamp - now);
      if (distance < delta) {
        delta = distance;
        best = index;
      }
    });
    return best;
  }

  async function loadWindGrid() {
    if (!map || !enabled) return;
    if (requestController) requestController.abort();
    requestController = new AbortController();
    const version = ++gridVersion;
    const boundsGrid = viewportGridCoordinates();
    const params = new URLSearchParams({
      latitude: boundsGrid.points.map(p => p.latitude.toFixed(4)).join(","),
      longitude: boundsGrid.points.map(p => p.longitude.toFixed(4)).join(","),
      hourly: "wind_speed_10m,wind_direction_10m",
      wind_speed_unit: "ms",
      forecast_days: "1",
      timezone: "auto"
    });

    try {
      const response = await fetch(API_URL + "?" + params.toString(), {
        signal: requestController.signal,
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("Open-Meteo HTTP " + response.status);
      const payload = await response.json();
      if (!enabled || version !== gridVersion) return;

      const locations = Array.isArray(payload) ? payload : [payload];
      if (locations.length < GRID_SIZE * GRID_SIZE) {
        throw new Error("Open-Meteo returned an incomplete wind grid");
      }
      const cells = locations.slice(0, GRID_SIZE * GRID_SIZE).map(location => {
        const hourly = location.hourly || {};
        const index = nearestTimeIndex(hourly.time);
        const speed = Number(hourly.wind_speed_10m && hourly.wind_speed_10m[index]);
        const direction = Number(hourly.wind_direction_10m && hourly.wind_direction_10m[index]);
        if (!Number.isFinite(speed) || !Number.isFinite(direction)) return null;
        const radians = direction * Math.PI / 180;
        return {
          speed,
          direction,
          // Convert meteorological "from" direction into east/north flow components.
          u: -speed * Math.sin(radians),
          v: -speed * Math.cos(radians)
        };
      });
      if (cells.some(cell => !cell)) throw new Error("Wind values are unavailable for part of the viewport");

      grid = { ...boundsGrid, cells };
      seedParticles();
      if (ctx) ctx.clearRect(0, 0, width, height);
      if (!frame && !moving && !reducedMotion) startAnimation();
    } catch (error) {
      if (error.name !== "AbortError") {
        console.warn("[SEA wind particles]", error);
        grid = null;
      }
    }
  }

  function interpolateWind(lng, lat) {
    if (!grid) return null;
    const west = grid.lngs[0];
    const east = grid.lngs[GRID_SIZE - 1];
    const north = grid.lats[0];
    const south = grid.lats[GRID_SIZE - 1];
    const spanLng = east - west || 1;
    const spanLat = north - south || 1;
    const x = clamp((lng - west) / spanLng, 0, 1) * (GRID_SIZE - 1);
    const y = clamp((north - lat) / spanLat, 0, 1) * (GRID_SIZE - 1);
    const x0 = Math.min(GRID_SIZE - 2, Math.floor(x));
    const y0 = Math.min(GRID_SIZE - 2, Math.floor(y));
    const tx = x - x0;
    const ty = y - y0;
    const at = (row, col) => grid.cells[row * GRID_SIZE + col];
    const a = at(y0, x0);
    const b = at(y0, x0 + 1);
    const c = at(y0 + 1, x0);
    const d = at(y0 + 1, x0 + 1);
    const blend = key =>
      a[key] * (1 - tx) * (1 - ty) +
      b[key] * tx * (1 - ty) +
      c[key] * (1 - tx) * ty +
      d[key] * tx * ty;
    const u = blend("u");
    const v = blend("v");
    return { u, v, speed: Math.hypot(u, v) };
  }

  function velocityAtPixel(x, y) {
    if (!grid) return null;
    const coordinate = map.unproject([x, y]);
    const wind = interpolateWind(coordinate.lng, coordinate.lat);
    if (!wind) return null;

    // Convert metres/second into a one-second geographic displacement, then
    // project it through MapLibre so the particle follows the current map scale.
    const cosLat = Math.max(0.12, Math.cos(coordinate.lat * Math.PI / 180));
    const nextLng = coordinate.lng + wind.u / (111320 * cosLat);
    const nextLat = coordinate.lat + wind.v / 110540;
    const originPx = map.project([coordinate.lng, coordinate.lat]);
    const nextPx = map.project([nextLng, nextLat]);
    let dx = nextPx.x - originPx.x;
    let dy = nextPx.y - originPx.y;
    const magnitude = Math.hypot(dx, dy);
    if (magnitude > 0) {
      dx /= magnitude;
      dy /= magnitude;
    }
    return { dx, dy, speed: wind.speed };
  }

  function respawn(particle) {
    particle.x = random(0, width);
    particle.y = random(0, height);
    particle.age = 0;
    particle.life = random(35, MAX_PARTICLE_AGE);
  }

  function animate(timestamp) {
    if (!enabled || moving || !grid || !ctx || reducedMotion) {
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(animate);
    if (timestamp - lastFrame < 15) return;
    lastFrame = timestamp;

    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0," + FADE_ALPHA + ")";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    for (const particle of particles) {
      if (particle.age++ > particle.life) {
        respawn(particle);
        continue;
      }
      const wind = velocityAtPixel(particle.x, particle.y);
      if (!wind || wind.speed < 0.15) {
        if (Math.random() < 0.018) respawn(particle);
        continue;
      }

      const oldX = particle.x;
      const oldY = particle.y;
      const intensity = clamp(wind.speed * 0.34, 0.35, 3.2);
      particle.x += wind.dx * intensity;
      particle.y += wind.dy * intensity;

      if (particle.x < -8 || particle.x > width + 8 || particle.y < -8 || particle.y > height + 8) {
        respawn(particle);
        continue;
      }

      ctx.beginPath();
      ctx.moveTo(oldX, oldY);
      ctx.lineTo(particle.x, particle.y);
      ctx.strokeStyle = windColor(wind.speed);
      ctx.lineWidth = wind.speed > 9 ? 1.65 : 1.15;
      ctx.globalAlpha = clamp(0.35 + wind.speed / 18, 0.35, 0.88);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function startAnimation() {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(animate);
  }

  function refreshViewport() {
    if (!enabled) return;
    if (refreshDebounce) clearTimeout(refreshDebounce);
    refreshDebounce = window.setTimeout(() => {
      refreshDebounce = 0;
      if (!enabled) return;
      resizeCanvas();
      loadWindGrid().then(() => {
        if (enabled && !moving && !reducedMotion) startAnimation();
      });
    }, 140);
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!canvas) return;
    canvas.style.opacity = enabled ? "1" : "0";
    if (!enabled) {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (requestController) requestController.abort();
      grid = null;
      ctx.clearRect(0, 0, width, height);
      if (refreshTimer) clearInterval(refreshTimer);
      refreshTimer = 0;
      return;
    }
    resizeCanvas();
    loadWindGrid();
    if (!frame && !reducedMotion) startAnimation();
    if (!refreshTimer) refreshTimer = window.setInterval(loadWindGrid, 10 * 60 * 1000);
  }

  function attach(mapInstance) {
    if (map || !mapInstance) return;
    map = mapInstance;
    canvas = document.createElement("canvas");
    canvas.className = "sea-wind-particles";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:absolute;inset:0;z-index:1;pointer-events:none;opacity:0;transition:opacity .2s ease";
    map.getContainer().appendChild(canvas);
    ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
    if (!ctx) return;

    resizeCanvas();
    map.on("movestart", () => { moving = true; });
    map.on("zoomstart", () => { moving = true; });
    map.on("moveend", () => {
      moving = false;
      refreshViewport();
    });
    map.on("zoomend", () => {
      moving = false;
      refreshViewport();
    });
    map.on("resize", () => {
      if (enabled && !moving) refreshViewport();
      else resizeCanvas();
    });
    window.addEventListener("resize", resizeCanvas, { passive: true });
    if (window.ResizeObserver) {
      resizeObserver = new ResizeObserver(resizeCanvas);
      resizeObserver.observe(map.getContainer());
    }

    window.addEventListener("sea:wind-layer-toggle", event => setEnabled(Boolean(event.detail && event.detail.enabled)));
  }

  window.addEventListener("sea:map-ready", event => attach(event.detail && event.detail.map));
  if (window.SEA_MAP_API && window.SEA_MAP_API.map) attach(window.SEA_MAP_API.map);

  window.SEA_WIND_PARTICLES = {
    enable: () => setEnabled(true),
    disable: () => setEnabled(false),
    get enabled() { return enabled; },
    refresh: loadWindGrid
  };
})();
