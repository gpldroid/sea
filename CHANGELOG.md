# Changelog

All notable project changes are documented here. Dates use YYYY-MM-DD.

## [Unreleased]

- Future changes will be recorded here.

## [2026-12-07]

### Added
- Cloudflare Worker gateway landing page with service overview.
- Combined Open-Meteo forecast and marine-weather proxy endpoint.
- 15-minute edge caching for normalized weather coordinates.
- Server-side AISStream WebSocket relay that reads its API key from a Cloudflare Worker secret.
- Progressive Web App manifest, application icon, install metadata, and service worker asset caching.
- Marine safety alerts for strong winds and high waves.
- Search for vessels, ports, places, and geographic coordinates.
- Animated wind-particle visualization.
- Vessel clustering, recent track trails, category filters, and a local watchlist.
- Port-specific pages and shared marine map interface.

### Changed
- Weather frontend now uses the Cloudflare proxy when configured, with direct Open-Meteo fallback.
- Updated project and Worker documentation to reflect the deployed architecture and current security boundaries.

### Security
- Kept the AISStream API key out of browser assets and public Hugo configuration.
- Added Worker-side validation for weather coordinates and AIS subscription messages.
- Documented Origin allowlisting and the need for edge rate limiting.
- Added local Wrangler secret/state files to .gitignore.

### Notes
- Live AIS remains disabled in the public site until AISSTREAM_API_KEY is configured as a Cloudflare Worker secret and the relay is verified.
- Weather and marine data depend on external provider availability and are informational, not navigational safety data.
