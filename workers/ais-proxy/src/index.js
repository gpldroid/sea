const UPSTREAM_URL = "https://stream.aisstream.io/v0/stream";
const WEATHER_TTL = 900;
const MAX_MESSAGE_CHARS = 32768;
const ALLOWED_TYPES = new Set(["PositionReport", "ShipStaticData"]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers
  }});
}
function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return Boolean(origin && String(env.ALLOWED_ORIGINS || "").split(",").map(v => v.trim()).includes(origin));
}
function cors(request) {
  return {
    "access-control-allow-origin": request.headers.get("Origin") || "",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "Content-Type",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function coordinates(url) {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
}
async function weather(request, env, ctx) {
  const headers = cors(request);
  if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const point = coordinates(new URL(request.url));
  if (!point) return json({ error: "Valid lat and lon query parameters are required" }, 400, headers);

  // Stable synthetic key: rounded coordinates share a 15-minute edge entry.
  const keyURL = new URL("/__sea_cache/weather", request.url);
  keyURL.searchParams.set("lat", String(point.lat));
  keyURL.searchParams.set("lon", String(point.lon));
  const key = new Request(keyURL.toString());
  const cache = caches.default;
  try {
    const hit = await cache.match(key);
    if (hit) {
      const outHeaders = new Headers(hit.headers);
      outHeaders.set("x-weather-cache", "HIT");
      outHeaders.set("access-control-allow-origin", request.headers.get("Origin"));
      outHeaders.set("vary", "Origin");
      return new Response(hit.body, { status: hit.status, headers: outHeaders });
    }
    const common = new URLSearchParams({
      latitude: String(point.lat), longitude: String(point.lon), timezone: "auto", forecast_days: "2"
    });
    const wp = new URLSearchParams(common);
    wp.set("current", "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m");
    wp.set("hourly", "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m");
    wp.set("wind_speed_unit", "kn");
    const mp = new URLSearchParams(common);
    mp.set("current", "wave_height,wave_direction,wave_period,sea_surface_temperature");
    mp.set("hourly", "wave_height,wave_direction,wave_period");
    const [wr, mr] = await Promise.all([
      fetch("https://api.open-meteo.com/v1/forecast?" + wp),
      fetch("https://marine-api.open-meteo.com/v1/marine?" + mp)
    ]);
    if (!wr.ok || !mr.ok) return json({
      error: "Open-Meteo upstream request failed",
      weatherStatus: wr.status, marineStatus: mr.status
    }, 502, headers);
    const [weatherData, marineData] = await Promise.all([wr.json(), mr.json()]);
    const response = json({ weather: weatherData, marine: marineData, coordinates: point }, 200, {
      ...headers, "cache-control": "public, max-age=900, s-maxage=900", "x-weather-cache": "MISS"
    });
    ctx.waitUntil(cache.put(key, response.clone()));
    return response;
  } catch (error) {
    console.error(JSON.stringify({ event: "weather_proxy_failed", message: String(error) }));
    return json({ error: "Weather service temporarily unavailable" }, 502, headers);
  }
}
function validateSubscription(raw) {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE_CHARS) throw new Error("Invalid subscription size");
  const message = JSON.parse(raw);
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("Subscription must be a JSON object");
  const boxes = message.BoundingBoxes;
  if (!Array.isArray(boxes) || boxes.length < 1 || boxes.length > 2) throw new Error("Invalid bounding boxes");
  for (const box of boxes) {
    if (!Array.isArray(box) || box.length !== 2) throw new Error("Invalid bounding box");
    for (const corner of box) {
      if (!Array.isArray(corner) || corner.length !== 2) throw new Error("Invalid bounding box corner");
      const [lat, lon] = corner.map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new Error("Bounding box coordinates out of range");
    }
  }
  const types = Array.isArray(message.FilterMessageTypes) ? message.FilterMessageTypes : [];
  if (types.some(type => !ALLOWED_TYPES.has(type))) throw new Error("Unsupported AIS message type");
  return { BoundingBoxes: boxes, FilterMessageTypes: types.length ? types : ["PositionReport", "ShipStaticData"] };
}
function closeSocket(socket, code = 1011, reason = "Proxy connection closed") {
  try { if (socket && socket.readyState < WebSocket.CLOSING) socket.close(code, reason); } catch (_) {}
}
async function relayAIS(request, env) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "WebSocket upgrade required" }, 426);
  if (!env.AISSTREAM_API_KEY) return json({ error: "AIS proxy is not configured" }, 503);
  if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);
  let upstreamResponse;
  try { upstreamResponse = await fetch(UPSTREAM_URL, { headers: { Upgrade: "websocket" } }); }
  catch (error) {
    console.error(JSON.stringify({ event: "ais_upstream_connect_failed", message: String(error) }));
    return json({ error: "AIS upstream unavailable" }, 502);
  }
  const upstream = upstreamResponse.webSocket;
  if (!upstream) return json({ error: "AIS upstream rejected the WebSocket connection" }, 502);
  const pair = new WebSocketPair();
  const client = pair[0], server = pair[1];
  server.accept({ allowHalfOpen: true });
  upstream.accept({ allowHalfOpen: true });
  let closed = false;
  const shutdown = (code, reason, initiator) => {
    if (closed) return;
    closed = true;
    if (initiator !== server) closeSocket(server, code, reason);
    if (initiator !== upstream) closeSocket(upstream, code, reason);
  };
  server.addEventListener("message", event => {
    try {
      const sub = validateSubscription(typeof event.data === "string" ? event.data : "");
      upstream.send(JSON.stringify({ APIKey: env.AISSTREAM_API_KEY, ...sub }));
    } catch (error) {
      console.warn(JSON.stringify({ event: "ais_subscription_rejected", message: String(error) }));
      shutdown(1008, "Invalid AIS subscription", server);
    }
  });
  upstream.addEventListener("message", event => {
    try { if (server.readyState === WebSocket.OPEN) server.send(event.data); }
    catch (error) {
      console.error(JSON.stringify({ event: "ais_downstream_send_failed", message: String(error) }));
      shutdown(1011, "AIS relay failed", upstream);
    }
  });
  server.addEventListener("close", event => shutdown(event.code || 1000, event.reason || "Client disconnected", server));
  upstream.addEventListener("close", event => shutdown(event.code || 1011, event.reason || "AIS upstream disconnected", upstream));
  server.addEventListener("error", () => shutdown(1011, "Client WebSocket error", server));
  upstream.addEventListener("error", () => shutdown(1011, "AIS upstream WebSocket error", upstream));
  return new Response(null, { status: 101, webSocket: client });
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ service: "sea-edge-gateway", aisConfigured: Boolean(env.AISSTREAM_API_KEY) });
    }
    if (url.pathname === "/weather" && (request.method === "GET" || request.method === "OPTIONS")) return weather(request, env, ctx);
    if (url.pathname === "/ws") return relayAIS(request, env);
    return json({ error: "Not found" }, 404);
  }
};
