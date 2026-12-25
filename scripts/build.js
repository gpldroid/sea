import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const STATIC_DIR = path.join(ROOT, "static");
const LAYOUTS_DIR = path.join(ROOT, "layouts");

const SITE = {
  title: "SEA | Marine Map & Vessel Tracking",
  siteName: "SEA",
  author: "SEA",
  language: "en",
  direction: "ltr",
  description: "A mobile-first marine map with marine weather, sea conditions and regional vessel tracking.",
  defaultImage: "images/og-sea.svg",
  mapStyle: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  latitude: 30.0,
  longitude: -10.0,
  zoom: 3,
  weatherEnabled: true,
  weatherProxyUrl: "/api/weather",
  digitrafficProxyUrl: "/api/ais",
  vesselDetailsUrl: "/vessel-details/"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readLayout(relPath) {
  return fs.readFileSync(path.join(LAYOUTS_DIR, relPath), "utf8");
}

function renderSeaMapApp(pageKey) {
  return readLayout("partials/sea-map-app.html")
    .replace(/\{\{\s*site\.Home\.RelPermalink\s*\}\}/g, "/")
    .replace(/\{\{\s*"([^"]+)"\s*\|\s*relLangURL\s*\}\}/g, (_m, p) => "/" + p)
    .replace(/\{\{\s*if eq \.Params\.pageKey "([^"]+)"\s*\}\}([\s\S]*?)\{\{\s*end\s*\}\}/g, (_m, key, content) =>
      pageKey === key ? content : ""
    );
}

function renderBottomNav(pageKey) {
  return readLayout("partials/app-bottom-nav.html")
    .replace(/\{\{\s*site\.Home\.RelPermalink\s*\}\}/g, "/")
    .replace(/\{\{\s*"([^"]+)"\s*\|\s*relLangURL\s*\}\}/g, (_m, p) => "/" + p)
    .replace(/\{\{\s*if eq \.Params\.pageKey "([^"]+)"\s*\}\}([\s\S]*?)\{\{\s*end\s*\}\}/g, (_m, key, content) =>
      pageKey === key ? content : ""
    );
}

function extractNavigatorSection(pageKey) {
  const source = readLayout("partials/navigator-page.html");
  const marker = `eq $key "${pageKey}"`;
  const startIdx = source.indexOf(marker);
  if (startIdx === -1) return "";
  const afterMarker = source.indexOf("-}}", startIdx);
  if (afterMarker === -1) return "";
  const bodyStart = afterMarker + 3;
  const nextBranch = source.slice(bodyStart).search(/\{\{-?\s*else/);
  const section = nextBranch === -1 ? source.slice(bodyStart) : source.slice(bodyStart, bodyStart + nextBranch);
  return section
    .replace(/\{\{\s*"([^"]+)"\s*\|\s*relLangURL\s*\}\}/g, (_m, p) => "/" + p)
    .trim();
}

function renderPrivacyContent() {
  const mdPath = path.join(ROOT, "content", "privacy", "_index.md");
  const raw = fs.readFileSync(mdPath, "utf8");
  const body = raw.replace(/^\+\+\+[\s\S]*?\+\+\+\s*/, "").trim();
  const html = body
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (trimmed.startsWith("## ")) {
        return `<h2>${escapeHtml(trimmed.slice(3))}</h2>`;
      }
      return `<p>${escapeHtml(trimmed)}</p>`;
    })
    .join("\n");
  return `<section class="content-page"><header><p class="eyebrow">SEA / PRIVACY</p><h1>Privacy</h1></header>${html}</section>`;
}

function renderPage({ route, title, description, isHome = false, pageKey = "", mainHtml }) {
  const isMapPage = isHome || pageKey === "map";
  const iconsHtml = readLayout("partials/navigator-icons.html").trim();
  const fullTitle = isHome ? SITE.title : `${title} | ${SITE.title}`;
  const ogType = isHome ? "website" : "article";
  const canonicalPath = route.startsWith("/") ? route : "/" + route;
  const shareImage = "/" + SITE.defaultImage;

  const schema = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE.title,
    url: "/",
    description,
    inLanguage: SITE.language
  };

  const seaConfig = {
    mapStyle: SITE.mapStyle,
    latitude: SITE.latitude,
    longitude: SITE.longitude,
    zoom: SITE.zoom,
    weatherEnabled: SITE.weatherEnabled,
    weatherProxyUrl: SITE.weatherProxyUrl,
    digitrafficProxyUrl: SITE.digitrafficProxyUrl,
    language: SITE.language,
    vesselDetailsUrl: SITE.vesselDetailsUrl
  };

  const headerHtml = isMapPage
    ? ""
    : `<header class="app-page-header">
      <a class="app-page-brand" href="/"><span class="app-page-brand-mark">S</span><span>SEA<span>.</span></span></a>
      <span class="app-page-title">${escapeHtml(title)}</span>
      <button type="button" class="app-page-install-btn" data-pwa-install aria-label="Install mobile app" hidden>Install</button>
      <a class="app-page-map-link" href="/" aria-label="Back to marine map">Map</a>
    </header>`;

  const bottomNavHtml = isMapPage ? "" : renderBottomNav(pageKey);

  const mapScripts = isMapPage
    ? `<script defer src="https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl.js"></script>
    <script src="/js/map-init.js" defer></script>
    <script src="/js/wind-particles.js" defer></script>
    <script src="/js/weather-marine.js" defer></script>
    <script src="/js/vessels-digitraffic.js" defer></script>
    <script src="/js/search-alerts.js" defer></script>`
    : "";

  const pageStyles = isMapPage
    ? `<link rel="stylesheet" href="/css/style.css">
  <link rel="stylesheet" href="/css/dashboard.css">
  <link rel="stylesheet" href="/css/app-shell.css">`
    : `<link rel="stylesheet" href="/css/style.css">
  <link rel="stylesheet" href="/css/dashboard.css">
  <link rel="stylesheet" href="/css/navigator.css">
  <link rel="stylesheet" href="/css/app-shell.css">
  <link rel="stylesheet" href="/css/app-nav.css">`;

  return `<!doctype html>
<html lang="${SITE.language}" dir="${SITE.direction}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#071b2a">
  <meta name="color-scheme" content="dark">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="SEA">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="manifest" href="/manifest.json">
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="author" content="${escapeHtml(SITE.author)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <link rel="canonical" href="${escapeHtml(canonicalPath)}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="${escapeHtml(SITE.siteName)}">
  <meta property="og:title" content="${escapeHtml(isHome ? SITE.title : title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalPath)}">
  <meta property="og:locale" content="en_US">
  <meta property="og:image" content="${shareImage}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(isHome ? SITE.title : title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${shareImage}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preconnect" href="https://unpkg.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl.css">
  ${pageStyles}
  <script type="application/ld+json">${JSON.stringify(schema)}</script>
</head>
<body class="${isMapPage ? "sea-app-page" : "sea-content-page"}">
  ${iconsHtml}
  ${headerHtml}
  <main id="main-content" tabindex="-1">
    ${mainHtml}
  </main>
  ${bottomNavHtml}
  <script>window.SEA_CONFIG = ${JSON.stringify(seaConfig)};</script>
  ${mapScripts}
  <script src="/js/navigator-pages.js" defer></script>
  <script src="/js/pwa-mobile.js" defer></script>
  <script>
    if ("serviceWorker" in navigator && window.isSecureContext) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" })
          .catch(error => console.warn("SEA service worker registration failed:", error));
      }, { once: true });
    }
  </script>
</body>
</html>
`;
}

function writePage(outputRelPath, html) {
  const fullPath = path.join(PUBLIC_DIR, outputRelPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, html, "utf8");
}

export function buildSite() {
  fs.rmSync(PUBLIC_DIR, { recursive: true, force: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.cpSync(STATIC_DIR, PUBLIC_DIR, { recursive: true });

  const pages = [
    {
      out: "index.html",
      route: "/",
      title: "SEA | Marine Weather & Vessel Tracking",
      description: SITE.description,
      isHome: true,
      pageKey: "",
      mainHtml: renderSeaMapApp("")
    },
    {
      out: "map/index.html",
      route: "/map/",
      title: "Live map",
      description: "Interactive marine map with vessel tracking and marine weather layers.",
      pageKey: "map",
      mainHtml: renderSeaMapApp("map")
    },
    {
      out: "weather/index.html",
      route: "/weather/",
      title: "Marine weather",
      description: "Marine wind, wave and sea-surface forecasts.",
      pageKey: "weather",
      mainHtml: extractNavigatorSection("weather")
    },
    {
      out: "vessels/index.html",
      route: "/vessels/",
      title: "Vessels",
      description: "Regional AIS vessel tracking and vessel records.",
      pageKey: "vessels",
      mainHtml: extractNavigatorSection("vessels")
    },
    {
      out: "vessel-details/index.html",
      route: "/vessel-details/",
      title: "Vessel details",
      description: "Inspect vessel identity, position and AIS metadata.",
      pageKey: "vessel-details",
      mainHtml: extractNavigatorSection("vessel-details")
    },
    {
      out: "alerts/index.html",
      route: "/alerts/",
      title: "Marine alerts",
      description: "Threshold-based marine weather awareness alerts.",
      pageKey: "alerts",
      mainHtml: extractNavigatorSection("alerts")
    },
    {
      out: "settings/index.html",
      route: "/settings/",
      title: "Settings",
      description: "Adjust local display preferences and units.",
      pageKey: "settings",
      mainHtml: extractNavigatorSection("settings")
    },
    {
      out: "privacy/index.html",
      route: "/privacy/",
      title: "Privacy",
      description: "SEA privacy information.",
      pageKey: "",
      mainHtml: renderPrivacyContent()
    }
  ];

  for (const page of pages) {
    writePage(page.out, renderPage(page));
  }
  console.log(`Built ${pages.length} pages into public/`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildSite();
}
