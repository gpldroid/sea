# SEA — Marine Weather & Vessel Intelligence

A bilingual (Arabic/English) Hugo website foundation for marine mapping, weather and future vessel tracking.

## Stack

- Hugo static site generator
- Vanilla HTML5, CSS3 and JavaScript
- MapLibre GL JS for interactive maps
- Open-Meteo Forecast and Marine APIs for weather and sea conditions
- AISStream integration boundary designed for a future authenticated server-side WebSocket relay

## Local development

Install the extended Hugo release, then run:

```sh
hugo server --buildDrafts
```

Build production files:

```sh
hugo --minify --gc
```

The generated website is written to `public/`.

## Configuration

Edit `hugo.toml` to change the base URL, map style, initial map center and zoom, and feature flags. The browser configuration is serialized by Hugo; do not put credentials or private API keys in it.

## AIS security boundary

The browser code intentionally does not connect directly to AISStream using a secret API key. A public static website cannot keep such a key confidential. The `assets/js/vessels/ais-stream.js` module accepts a server-side relay URL; configure `params.aisProxyUrl` only after deploying an authenticated relay.

## Data and safety

Map tiles and weather are supplied by external services and may be delayed or unavailable. This site is informational and is not a navigational or safety instrument.

## Deployment

GitHub Actions builds the site on pushes to `main` and deploys the artifact to GitHub Pages. In repository settings, set Pages' build and deployment source to **GitHub Actions**.
