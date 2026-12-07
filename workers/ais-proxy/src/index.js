/**
 * SEA AISStream WebSocket relay.
 * The AISStream API key is provided only through the AISSTREAM_API_KEY Worker secret.
 */
const UPSTREAM_URL = "https://stream.aisstream.io/v0/stream";
const MAX_MESSAGE_CHARS = 32_768;
const ALLOWED_TYPES = new Set(["PositionReport", "ShipStaticData"]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return Boolean(origin && allowed.includes(origin));
}

function validateSubscription(raw) {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE_CHARS) {
    throw new Error("Invalid subscription size");
  }
  const message = JSON.parse(raw);
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new Error("Subscription must be a JSON object");
  }
  const boxes = message.BoundingBoxes;
  if (!Array.isArray(boxes) || boxes.length < 1 || boxes.length > 2) {
    throw new Error("Invalid bounding boxes");
  }
  for (const box of boxes) {
    if (!Array.isArray(box) || box.length !== 2) throw new Error("Invalid bounding box");
    for (const corner of box) {
      if (!Array.isArray(corner) || corner.length !== 2) throw new Error("Invalid bounding box corner");
      const [lat, lon] = corner.map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        throw new Error("Bounding box coordinates out of range");
      }
    }
  }
  const types = Array.isArray(message.FilterMessageTypes) ? message.FilterMessageTypes : [];
  if (types.some((type) => !ALLOWED_TYPES.has(type))) throw new Error("Unsupported AIS message type");
  return {
    BoundingBoxes: boxes,
    FilterMessageTypes: types.length ? types : ["PositionReport", "ShipStaticData"],
  };
}

function closeSocket(socket, code = 1011, reason = "Proxy connection closed") {
  try {
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(code, reason);
  } catch (_) {}
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ service: "sea-ais-proxy", ready: Boolean(env.AISSTREAM_API_KEY) });
    }
    if (url.pathname !== "/ws") return json({ error: "Not found" }, 404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WebSocket upgrade required" }, 426);
    }
    if (!env.AISSTREAM_API_KEY) return json({ error: "AIS proxy is not configured" }, 503);
    if (!isAllowedOrigin(request, env)) return json({ error: "Origin not allowed" }, 403);

    let upstreamResponse;
    try {
      upstreamResponse = await fetch(UPSTREAM_URL, { headers: { Upgrade: "websocket" } });
    } catch (error) {
      console.error(JSON.stringify({ event: "ais_upstream_connect_failed", message: String(error) }));
      return json({ error: "AIS upstream unavailable" }, 502);
    }

    const upstream = upstreamResponse.webSocket;
    if (!upstream) {
      console.error(JSON.stringify({ event: "ais_upstream_upgrade_failed", status: upstreamResponse.status }));
      return json({ error: "AIS upstream rejected the WebSocket connection" }, 502);
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.accept({ allowHalfOpen: true });
    upstream.accept({ allowHalfOpen: true });

    let closed = false;
    const shutdown = (code, reason, initiator) => {
      if (closed) return;
      closed = true;
      if (initiator !== server) closeSocket(server, code, reason);
      if (initiator !== upstream) closeSocket(upstream, code, reason);
    };

    server.addEventListener("message", (event) => {
      try {
        const raw = typeof event.data === "string" ? event.data : "";
        const subscription = validateSubscription(raw);
        upstream.send(JSON.stringify({ APIKey: env.AISSTREAM_API_KEY, ...subscription }));
      } catch (error) {
        console.warn(JSON.stringify({ event: "ais_subscription_rejected", message: String(error) }));
        shutdown(1008, "Invalid AIS subscription", server);
      }
    });

    upstream.addEventListener("message", (event) => {
      try {
        if (server.readyState === WebSocket.OPEN) server.send(event.data);
      } catch (error) {
        console.error(JSON.stringify({ event: "ais_downstream_send_failed", message: String(error) }));
        shutdown(1011, "AIS relay failed", upstream);
      }
    });

    server.addEventListener("close", (event) => shutdown(event.code || 1000, event.reason || "Client disconnected", server));
    upstream.addEventListener("close", (event) => shutdown(event.code || 1011, event.reason || "AIS upstream disconnected", upstream));
    server.addEventListener("error", () => shutdown(1011, "Client WebSocket error", server));
    upstream.addEventListener("error", () => shutdown(1011, "AIS upstream WebSocket error", upstream));

    return new Response(null, { status: 101, webSocket: client });
  },
};
