# SEA Cloudflare Edge Gateway

One Cloudflare Worker serves two fixed-purpose endpoints:

- `GET /weather?lat=..&lon=..` — fetches Open-Meteo forecast + marine data and caches the combined response at the edge for 15 minutes.
- `wss://.../ws` — relays AISStream WebSocket messages, injecting the API key from the private `AISSTREAM_API_KEY` Worker secret.

## Endpoints

- Weather: `https://sea-ais-proxy.fastseo.workers.dev/weather`
- AIS WebSocket: `wss://sea-ais-proxy.fastseo.workers.dev/ws`
- Health: `https://sea-ais-proxy.fastseo.workers.dev/health`

The health endpoint reports only whether the AIS secret is configured; it never returns the secret.

## Deploy and configure

From this directory:

```sh
npm install -g wrangler
wrangler login
wrangler secret put AISSTREAM_API_KEY
wrangler deploy
```

Enter the AISStream key only into the hidden Wrangler prompt. Never paste it into chat, source code, `vars`, GitHub, or frontend configuration.

Set `ALLOWED_ORIGINS` in `wrangler.jsonc` to the exact production browser origin(s). For the GitHub Pages deployment this is currently `https://gpldroid.github.io`. Do not use wildcard origins.

After deploying, check:

- `/health` returns `aisConfigured: true` after the secret has been installed.
- `/weather?lat=35.77&lon=-5.80` returns `weather` and `marine` objects.
- The weather response exposes `Cache-Control: public, max-age=0, s-maxage=900`; repeat requests for the same normalized URL are served from Workers Cache. Inspect `Cf-Cache-Status` in Cloudflare observability to confirm HIT/MISS.

## Cache behavior

Coordinates are validated and normalized to three decimal places, and the browser sends those normalized values in the URL. Successful weather responses are cached for 900 seconds (15 minutes) by Cloudflare Workers Cache, enabled in Wrangler configuration. The cache key is the request URL, including latitude and longitude; no user identity or secret is part of the key. Cloudflare's managed Workers Cache provides edge/tiered caching without relying on the Cache API, whose cache storage is not available on workers.dev deployments.

## Hugo site integration

`hugo.toml` configures `weatherProxyUrl` to the Worker weather endpoint and the frontend sends rounded coordinates to it. Keep `AIS_API_KEY` empty in `static/js/vessels-ais.js`; the browser connects only to the Worker WebSocket URL configured as `aisProxyUrl`.

To enable live AIS, set `aisProxyUrl` in `hugo.toml` to:

```toml
aisProxyUrl = "wss://sea-ais-proxy.fastseo.workers.dev/ws"
```

The project intentionally leaves live AIS disabled until the secret has been configured and verified.

## Security boundaries

- The upstream AIS host is fixed; the Worker is not a general-purpose proxy.
- AIS subscription size, geographic bounds, and message types are validated.
- The secret is read only from the Worker secret binding and inserted server-side.
- Browser Origin allowlisting is a browser-origin control, not authentication; non-browser clients can forge Origin. Add Cloudflare rate limiting before broad public production use.
- The weather API is public data and the endpoint has coordinate validation and caching, but it is still a public endpoint; apply edge rate limiting/abuse controls if traffic grows.
- Never commit `.dev.vars`, `.env`, or Wrangler secrets.
