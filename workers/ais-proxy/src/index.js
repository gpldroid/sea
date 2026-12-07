const DIGITRAFFIC_URL = "https://meri.digitraffic.fi/api/ais/v1/locations";
const DIGITRAFFIC_USER = "SEA Marine Dashboard (https://gpldroid.github.io/sea/)";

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

function coordinates(url, includeRadius = false) {
  const latText = url.searchParams.get("lat");
  const lonText = url.searchParams.get("lon");
  if (latText === null || lonText === null || !latText.trim() || !lonText.trim()) return null;
  const lat = Number(latText);
  const lon = Number(lonText);
  const radius = includeRadius ? Number(url.searchParams.get("radius") || 100) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
      lat < -90 || lat > 90 || lon < -180 || lon > 180 ||
      (includeRadius && (!Number.isFinite(radius) || radius < 1 || radius > 250))) return null;
  const point = { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
  if (includeRadius) point.radius = Math.round(radius);
  return point;
}

async function digitraffic(request, env) {
  const headers = cors(request);
  if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403, headers);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const point = coordinates(new URL(request.url), true);
  if (!point) return json({ error: "Valid lat, lon and radius (1-250 km) are required" }, 400, headers);

  const upstreamUrl = new URL(DIGITRAFFIC_URL);
  upstreamUrl.searchParams.set("latitude", String(point.lat));
  upstreamUrl.searchParams.set("longitude", String(point.lon));
  upstreamUrl.searchParams.set("radius", String(point.radius));
  // Keep the upstream URL stable within each minute so Cloudflare's 60s cache is reusable.
  const to = Math.floor(Date.now() / 60000) * 60000;
  upstreamUrl.searchParams.set("from", String(to - 30 * 60 * 1000));
  upstreamUrl.searchParams.set("to", String(to));

  try {
    const response = await fetch(upstreamUrl.toString(), {
      headers: {
        "accept": "application/geo+json, application/json",
        "accept-encoding": "gzip",
        "digitraffic-user": DIGITRAFFIC_USER
      },
      cf: { cacheTtl: 60, cacheEverything: true }
    });
    if (!response.ok) {
      console.warn(JSON.stringify({ event: "digitraffic_upstream_error", status: response.status }));
      return json({ error: "Digitraffic AIS service unavailable", upstreamStatus: response.status }, 502, headers);
    }

    const data = await response.json();
    if (!data || data.type !== "FeatureCollection" || !Array.isArray(data.features)) {
      return json({ error: "Unexpected Digitraffic response" }, 502, headers);
    }

    return json({
      source: "digitraffic",
      coverage: "Finland and the Baltic Sea region",
      fetchedAt: new Date().toISOString(),
      coordinates: point,
      count: data.features.length,
      data
    }, 200, {
      ...headers,
      "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=30"
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "digitraffic_proxy_failed", message: String(error) }));
    return json({ error: "Digitraffic AIS service temporarily unavailable" }, 502, headers);
  }
}


async function vesselMetadata(request, env) {
  const headers = cors(request);
  if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403, headers);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const mmsi = new URL(request.url).searchParams.get("mmsi") || "";
  if (!/^\d{9}$/.test(mmsi)) return json({ error: "A valid 9-digit MMSI is required" }, 400, headers);
  try {
    const response = await fetch(`https://meri.digitraffic.fi/api/ais/v1/vessels/${mmsi}`, {
      headers: { "accept": "application/json", "accept-encoding": "gzip", "digitraffic-user": DIGITRAFFIC_USER },
      cf: { cacheTtl: 900, cacheEverything: true }
    });
    if (response.status === 404) return json({ error: "Vessel metadata not found" }, 404, headers);
    if (!response.ok) return json({ error: "Digitraffic vessel metadata unavailable", upstreamStatus: response.status }, 502, headers);
    return json({ source: "digitraffic", vessel: await response.json() }, 200, {
      ...headers, "cache-control": "public, max-age=0, s-maxage=900, stale-while-revalidate=60"
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "digitraffic_metadata_failed", message: String(error) }));
    return json({ error: "Digitraffic vessel metadata temporarily unavailable" }, 502, headers);
  }
}

async function weather(request, env) {
  const headers = cors(request);
  if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403, headers);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const point = coordinates(new URL(request.url));
  if (!point) return json({ error: "Valid lat and lon query parameters are required" }, 400, headers);

  try {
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
    return json({ weather: weatherData, marine: marineData, coordinates: point }, 200, {
      ...headers, "cache-control": "public, max-age=0, s-maxage=900"
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "weather_proxy_failed", message: String(error) }));
    return json({ error: "Weather service temporarily unavailable" }, 502, headers);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SEA Edge Gateway</title></head><body><h1>SEA Edge Gateway</h1><p>Marine data gateway is online.</p><ul><li><a href="/health">Health</a></li><li>/weather?lat=35.77&amp;lon=-5.80 — Open-Meteo</li><li>/ais?lat=60.17&amp;lon=24.94&amp;radius=100 — Digitraffic AIS (regional coverage)</li></ul></body></html>`, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
      });
    }
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ service: "sea-edge-gateway", providers: { vessels: "digitraffic", weather: "open-meteo" } });
    }
    if (url.pathname === "/weather" && (request.method === "GET" || request.method === "OPTIONS")) return weather(request, env);
    if (url.pathname === "/ais" && (request.method === "GET" || request.method === "OPTIONS")) return digitraffic(request, env);
    if (url.pathname === "/vessel" && (request.method === "GET" || request.method === "OPTIONS")) return vesselMetadata(request, env);
    return json({ error: "Not found" }, 404);
  }
};
