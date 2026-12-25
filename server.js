import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { buildSite } from "./scripts/build.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

const DIGITRAFFIC_URL = "https://meri.digitraffic.fi/api/ais/v1/locations";
const DIGITRAFFIC_USER = "SEA Marine Dashboard (Node.js server)";

const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key, data, ttlMs) {
  if (cache.size > 200) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function parseCoordinates(query, includeRadius = false) {
  const latText = String(query.lat ?? "").trim();
  const lonText = String(query.lon ?? "").trim();
  if (!latText || !lonText) return null;
  const lat = Number(latText);
  const lon = Number(lonText);
  const radius = includeRadius ? Number(query.radius ?? 100) : null;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180 ||
    (includeRadius && (!Number.isFinite(radius) || radius < 1 || radius > 250))
  ) {
    return null;
  }
  const point = { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
  if (includeRadius) point.radius = Math.round(radius);
  return point;
}

if (!fs.existsSync(path.join(PUBLIC_DIR, "index.html"))) {
  buildSite();
}

const app = express();
app.disable("x-powered-by");

app.get("/health", (_req, res) => {
  res.json({
    service: "sea-marine-app",
    providers: { vessels: "digitraffic", weather: "open-meteo" }
  });
});

app.get("/api/ais", async (req, res) => {
  const point = parseCoordinates(req.query, true);
  if (!point) {
    return res.status(400).json({ error: "Valid lat, lon and radius (1-250 km) are required" });
  }

  const cacheKey = `ais:${point.lat}:${point.lon}:${point.radius}`;
  const cached = getCached(cacheKey);
  if (cached) {
    res.set("cache-control", "public, max-age=30");
    return res.json(cached);
  }

  const upstreamUrl = new URL(DIGITRAFFIC_URL);
  upstreamUrl.searchParams.set("latitude", String(point.lat));
  upstreamUrl.searchParams.set("longitude", String(point.lon));
  upstreamUrl.searchParams.set("radius", String(point.radius));
  const to = Math.floor(Date.now() / 60000) * 60000;
  upstreamUrl.searchParams.set("from", String(to - 30 * 60 * 1000));
  upstreamUrl.searchParams.set("to", String(to));

  try {
    const response = await fetch(upstreamUrl.toString(), {
      headers: {
        accept: "application/geo+json, application/json",
        "digitraffic-user": DIGITRAFFIC_USER
      }
    });
    if (!response.ok) {
      return res.status(502).json({
        error: "Digitraffic AIS service unavailable",
        upstreamStatus: response.status
      });
    }
    const data = await response.json();
    if (!data || data.type !== "FeatureCollection" || !Array.isArray(data.features)) {
      return res.status(502).json({ error: "Unexpected Digitraffic response" });
    }
    const payload = {
      source: "digitraffic",
      coverage: "Finland and the Baltic Sea region",
      fetchedAt: new Date().toISOString(),
      coordinates: point,
      count: data.features.length,
      data
    };
    setCached(cacheKey, payload, 60 * 1000);
    res.set("cache-control", "public, max-age=30");
    return res.json(payload);
  } catch (error) {
    console.error("AIS proxy failed:", error);
    return res.status(502).json({ error: "Digitraffic AIS service temporarily unavailable" });
  }
});

app.get("/api/vessel", async (req, res) => {
  const mmsi = String(req.query.mmsi ?? "").trim();
  if (!/^\d{9}$/.test(mmsi)) {
    return res.status(400).json({ error: "A valid 9-digit MMSI is required" });
  }

  const cacheKey = `vessel:${mmsi}`;
  const cached = getCached(cacheKey);
  if (cached) {
    res.set("cache-control", "public, max-age=300");
    return res.json(cached);
  }

  try {
    const response = await fetch(`https://meri.digitraffic.fi/api/ais/v1/vessels/${mmsi}`, {
      headers: {
        accept: "application/json",
        "digitraffic-user": DIGITRAFFIC_USER
      }
    });
    if (response.status === 404) {
      return res.status(404).json({ error: "Vessel metadata not found" });
    }
    if (!response.ok) {
      return res.status(502).json({
        error: "Digitraffic vessel metadata unavailable",
        upstreamStatus: response.status
      });
    }
    const payload = { source: "digitraffic", vessel: await response.json() };
    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.set("cache-control", "public, max-age=300");
    return res.json(payload);
  } catch (error) {
    console.error("Vessel metadata proxy failed:", error);
    return res.status(502).json({ error: "Digitraffic vessel metadata temporarily unavailable" });
  }
});

app.get("/api/weather", async (req, res) => {
  const point = parseCoordinates(req.query, false);
  if (!point) {
    return res.status(400).json({ error: "Valid lat and lon query parameters are required" });
  }

  const cacheKey = `weather:${point.lat}:${point.lon}`;
  const cached = getCached(cacheKey);
  if (cached) {
    res.set("cache-control", "public, max-age=300");
    return res.json(cached);
  }

  try {
    const common = new URLSearchParams({
      latitude: String(point.lat),
      longitude: String(point.lon),
      timezone: "auto",
      forecast_days: "2"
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

    if (!wr.ok || !mr.ok) {
      return res.status(502).json({
        error: "Open-Meteo upstream request failed",
        weatherStatus: wr.status,
        marineStatus: mr.status
      });
    }

    const [weatherData, marineData] = await Promise.all([wr.json(), mr.json()]);
    const payload = { weather: weatherData, marine: marineData, coordinates: point };
    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.set("cache-control", "public, max-age=300");
    return res.json(payload);
  } catch (error) {
    console.error("Weather proxy failed:", error);
    return res.status(502).json({ error: "Weather service temporarily unavailable" });
  }
});

app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));

app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "Not found" });
  }
  return res.status(404).sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`SEA server listening on http://${HOST}:${PORT}`);
});
