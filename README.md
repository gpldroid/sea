# SEA — Mobile-first marine intelligence

SEA is a mobile-first marine web app built with Hugo and designed to feel at home on Android phones. The home screen opens directly into an interactive marine map, with quick access to marine weather and vessel traffic. The site is installable as a Progressive Web App (PWA).

## App experience

- **Marine map:** MapLibre GL map with location search, geolocation, map coordinates and point inspection.
- **Marine weather:** Wind, gusts, wave height, wave period and sea-surface conditions from Open-Meteo.
- **Vessel traffic:** AIS positions and vessel details through the existing Cloudflare Worker proxy.
- **Map overlays:** Vessel markers, clustering, selected-vessel trails and wind particles.
- **PWA:** Installable manifest and service worker with an offline app shell.
- **Responsive navigation:** Touch-sized bottom navigation on mobile and a compact app navigation on larger screens.

## Hugo architecture

```text
.
├── .github/workflows/hugo.yml
├── archetypes/
├── content/
│   ├── _index.md
│   ├── map.md
│   ├── weather.md
│   ├── vessels.md
│   ├── vessel-details.md
│   └── privacy/
├── layouts/
│   ├── _default/
│   │   ├── baseof.html
│   │   ├── single.html
│   │   └── list.html
│   ├── index.html
│   └── partials/
│       ├── app-bottom-nav.html
│       ├── navigator-icons.html
│       ├── navigator-page.html
│       └── sea-map-app.html
├── static/
│   ├── css/
│   ├── images/
│   ├── js/
│   ├── manifest.json
│   └── sw.js
├── workers/ais-proxy/
└── hugo.toml
```

The homepage and `/map/` use the same marine map app partial. A single Hugo base template owns the document shell, metadata, stylesheets, PWA registration and shared navigation. Page-specific screens reuse the shared navigation partials.

## Local development

Requires Hugo Extended.

```sh
hugo server --buildDrafts
```

Production build:

```sh
hugo --minify --gc
```

The generated site is written to `public/`.

## Data services

Configuration is in `hugo.toml`. The existing Cloudflare Worker name and endpoints are preserved:

- Weather: `https://sea-ais-proxy.fastseo.workers.dev/weather`
- AIS: `https://sea-ais-proxy.fastseo.workers.dev/ais`

Worker source and deployment configuration remain in `workers/ais-proxy/`. Do not rename the Worker without updating the site configuration and deployment.

Open-Meteo provides forecast weather and marine model data. Digitraffic Marine provides AIS vessel positions and metadata; its available coverage is regional and focuses on Finland and the Baltic Sea. The interface must not imply global AIS coverage.

## PWA

- `static/manifest.json` defines the installable app.
- `static/sw.js` caches the app shell and essential routes.
- `static/images/pwa-icon.svg` is the app icon.

## Deployment

GitHub Actions builds the site using Hugo Extended and deploys the generated `public/` directory to GitHub Pages. The repository's existing GitHub Pages workflow and Cloudflare Worker integration are retained.

## Marine data notice

Weather and AIS data can be delayed, incomplete or unavailable. SEA is an informational tool and is not a replacement for official nautical charts, approved navigation systems, maritime warnings or rescue services. Never rely on this site alone for navigation or safety decisions.
