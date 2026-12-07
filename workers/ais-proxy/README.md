# SEA Cloudflare Edge Gateway

Cloudflare Worker for SEA. It proxies marine weather from Open-Meteo and regional AIS vessel data from Digitraffic Marine. No AISStream credentials or API secrets are used.

## Endpoints

- `GET /health` — active provider names.
- `GET /weather?lat=35.77&lon=-5.80` — Open-Meteo forecast + marine conditions; edge cache 15 minutes.
- `GET /ais?lat=60.17&lon=24.94&radius=100` — Digitraffic AIS GeoJSON around a point; radius is limited to 1–250 km and edge cache is 60 seconds.
- `GET /vessel?mmsi=230629000` — metadata for one MMSI; edge cache 15 minutes.

Digitraffic coverage is regional and focuses on Finnish waterways and the Baltic Sea. It is not a global AIS provider. Its public API provides vessel positions and metadata; the Worker uses the official REST API and sends the required `Digitraffic-User` identification header.

## Deploy

From this directory:

```sh
npm install -g wrangler
wrangler login
wrangler deploy
```

No `AISSTREAM_API_KEY` secret is required. The existing Worker name and URL remain unchanged, but the Worker code must be redeployed for the new `/ais` and `/vessel` routes to become active.

Set `ALLOWED_ORIGINS` in `wrangler.jsonc` to the exact website origins. The current GitHub Pages origin is `https://gpldroid.github.io`. Do not use a wildcard.

## Site configuration

`hugo.toml` points to:

```toml
weatherProxyUrl = "https://sea-ais-proxy.fastseo.workers.dev/weather"
digitrafficProxyUrl = "https://sea-ais-proxy.fastseo.workers.dev/ais"
```

The browser polls the AIS endpoint on map movement and every 60 seconds. When a vessel is selected, the frontend requests its metadata through `/vessel`. The Worker validates coordinates, limits the search radius, validates the MMSI, and caches upstream responses.

## Caching and attribution

- Weather responses: 900 seconds.
- AIS location responses: 60 seconds.
- Vessel metadata: 900 seconds.
- Digitraffic attribution: Fintraffic / Digitraffic Marine, CC BY 4.0.
- Open-Meteo attribution and model-provider credits must remain visible in the site UI/documentation. Open-Meteo commercial usage may require a commercial API plan/key; check the current terms before commercial deployment.

## Security and operational notes

- Only fixed upstream URLs are used; the Worker is not an arbitrary URL proxy.
- The AIS radius is capped at 250 km to limit response size and upstream load.
- CORS is restricted by `ALLOWED_ORIGINS`; Origin checks are not authentication.
- Add Cloudflare rate limiting before opening the proxy to broader public traffic.
- Do not put credentials or secrets in the frontend or Git.

## Smoke checks after deployment

```sh
curl -i https://sea-ais-proxy.fastseo.workers.dev/health
curl -i "https://sea-ais-proxy.fastseo.workers.dev/ais?lat=60.17&lon=24.94&radius=50" \
  -H "Origin: https://gpldroid.github.io"
curl -i "https://sea-ais-proxy.fastseo.workers.dev/weather?lat=35.77&lon=-5.80" \
  -H "Origin: https://gpldroid.github.io"
```

The AIS smoke test should return a GeoJSON FeatureCollection wrapped in a `data` property. Results outside Digitraffic's coverage can legitimately be empty.
