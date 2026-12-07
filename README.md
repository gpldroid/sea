# SEA — Marine Weather & Vessel Intelligence

SEA is a light, responsive marine intelligence platform built with Hugo. It combines independent workspace pages for overview, live maps, vessel tracking, marine weather, ports, alerts, analytics and preferences.

## Features

- Interactive marine map powered by MapLibre GL JS.
- Port pages for Morocco, including map positioning and local marine conditions.
- Marine weather and wave forecasts from Open-Meteo through the existing Cloudflare Worker.
- Animated wind particles for visualizing wind direction and speed.
- AIS vessel tracking powered by Digitraffic Marine through the REST proxy, including clustering, trails, filters and a watchlist.
- Search for ports, vessels and coordinates, with wind and swell alerts.
- Progressive Web App support with a Service Worker and offline asset caching.
- Unified light Navigator interface with a responsive sidebar, accessible icon navigation and independent dashboard pages.

## Workspace pages\n\n- `/` — Overview and live service summary.\n- `/map/` — Interactive MapLibre marine map.\n- `/vessels/` — Regional AIS vessel list with search, sorting and pagination.\n- `/vessel-details/?mmsi=...` — Vessel metadata lookup.\n- `/weather/` — Current marine conditions and hourly forecast.\n- `/ports/` — Moroccan port directory and individual port views.\n- `/alerts/` — Informational wind and wave threshold alerts.\n- `/analytics/` — Live data summary and forecast profile.\n- `/settings/` — Browser-local display preferences.\n\n## Technology

- Hugo static site generator.
- HTML, CSS and vanilla JavaScript.
- MapLibre GL JS.
- Open-Meteo Forecast and Marine APIs.
- Digitraffic Marine REST API.
- Cloudflare Workers as the existing weather and AIS gateway.
- GitHub Actions and GitHub Pages.

## Local development

Requires Hugo Extended.

    hugo server --buildDrafts

Production build:

    hugo --minify --gc

The generated site is written to public/.

## Configuration

General settings are in hugo.toml, including the map center, map style, feature flags and the existing Cloudflare Worker endpoints. Do not put API secrets in this file or in browser-side JavaScript.

### Data providers and Cloudflare Worker

The Worker source remains in workers/ais-proxy/ for compatibility with the existing deployment. The current Worker name and URL are intentionally preserved:

- Weather: https://sea-ais-proxy.fastseo.workers.dev/weather
- AIS: https://sea-ais-proxy.fastseo.workers.dev/ais

Open-Meteo supplies forecast weather and marine model data. Digitraffic Marine supplies vessel positions and metadata, with coverage focused on Finland and the Baltic Sea rather than global AIS coverage. Vessel positions refresh approximately every 60 seconds; vessel metadata is requested when a vessel is selected.

After changing Worker source, deploy it using the existing Worker name and verify the /health, /weather and /ais endpoints. Do not rename the Worker without updating all clients and deployment settings.

## PWA

- static/manifest.json defines the installable app.
- static/sw.js handles caching and offline shell behavior.
- static/images/pwa-icon.svg is the application icon.

## Deployment

GitHub Actions builds and deploys the site when changes are pushed to main. Configure GitHub Pages to use GitHub Actions as its source.

## Data safety

Information is provided for awareness and is not a replacement for official nautical charts, navigational systems or maritime safety services. Data may be delayed or unavailable depending on upstream provider availability and network connectivity. Never rely on this site alone for navigation or rescue decisions.
