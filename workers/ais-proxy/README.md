# SEA AISStream Worker

This Worker relays the browser's AISStream WebSocket subscription without exposing the AISStream API key in public JavaScript.

## Deployed Worker

The Worker has been uploaded to Cloudflare and its workers.dev endpoint is enabled:

- WebSocket: `wss://sea-ais-proxy.fastseo.workers.dev/ws`
- Health: `https://sea-ais-proxy.fastseo.workers.dev/health`

The AISSTREAM_API_KEY secret is not configured yet, so the health endpoint reports `ready: false` and live relay connections are not active until the secret is added.

## Configure

1. Install Wrangler and authenticate with the Cloudflare account:
   `npm install -g wrangler`
   `wrangler login`
2. From this directory, store the AISStream key as a Worker secret:
   `wrangler secret put AISSTREAM_API_KEY`
3. Set `ALLOWED_ORIGINS` in `wrangler.jsonc` to the exact production origin(s), comma-separated. Do not use wildcard origins.
4. Deploy:
   `wrangler deploy`
5. Confirm the health endpoint returns `ready: true`:
   `https://sea-ais-proxy.fastseo.workers.dev/health`

## Connect the Hugo site

In the repository's `hugo.toml`, set:

```toml
[params]
  aisProxyUrl = "wss://sea-ais-proxy.<your-subdomain>.workers.dev/ws"
```

Commit the setting and redeploy the Hugo site. Keep `AIS_API_KEY` empty in `static/js/vessels-ais.js`. The frontend automatically uses demo mode only when neither a direct key nor a Worker URL is configured.

## Security notes

- The upstream host is fixed to AISStream; this endpoint is not a general-purpose WebSocket proxy.
- Only PositionReport and ShipStaticData subscriptions are accepted, with validated geographic bounds and bounded message sizes.
- Browser Origin checks reduce casual cross-origin use but are not authentication; non-browser clients can forge Origin. Add Cloudflare rate limiting or an application-issued short-lived token before broad public production use.
- Never commit the AISStream key, Wrangler secrets, or local environment files.
