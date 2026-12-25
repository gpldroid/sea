import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const pq0 = clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq1 = clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq2 = clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);

  const d0x = v0x - e0x * pq0, d0y = v0y - e0y * pq0;
  const d1x = v1x - e1x * pq1, d1y = v1y - e1y * pq1;
  const d2x = v2x - e2x * pq2, d2y = v2y - e2y * pq2;

  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = d0x * d0x + d0y * d0y;
  const d1 = d1x * d1x + d1y * d1y;
  const d2 = d2x * d2x + d2y * d2y;
  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);

  const dist = Math.sqrt(Math.min(d0, d1, d2));
  const inside = c0 > 0 && c1 > 0 && c2 > 0;
  return inside ? -dist : dist;
}

function renderMarineIcon(size, { maskable = false, rounded = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = maskable ? 0.72 : 0.92;
  const aa = 1.5 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const v = (py + 0.5) / size;

      // Normalized coordinates centered at (0, 0) within [-0.5, 0.5]
      const x = (u - 0.5) / scale;
      const y = (v - 0.5) / scale;

      // Deep ocean radial gradient background (#071b2a -> #0f3850)
      const rad = Math.hypot(u - 0.5, v - 0.38);
      const bgMix = clamp(1 - rad * 1.45, 0, 1);
      let r = mix(7, 17, bgMix);
      let g = mix(27, 60, bgMix);
      let b = mix(42, 82, bgMix);
      let a = 255;

      // Optional rounded-rect alpha mask for "any" icons
      if (rounded) {
        const rx = Math.abs(u - 0.5) - 0.30;
        const ry = Math.abs(v - 0.5) - 0.30;
        const dBox = Math.hypot(Math.max(rx, 0), Math.max(ry, 0)) + Math.min(Math.max(rx, ry), 0) - 0.20;
        a = Math.round(255 * (1 - smoothstep(-aa, aa, dBox)));
      }

      // Outer subtle compass ring
      const dRing = Math.abs(Math.hypot(x, y) - 0.37) - 0.012;
      const ringAlpha = 1 - smoothstep(-aa, aa, dRing);
      if (ringAlpha > 0) {
        r = mix(r, 85, ringAlpha * 0.45);
        g = mix(g, 213, ringAlpha * 0.45);
        b = mix(b, 198, ringAlpha * 0.45);
      }

      // Stylized compass sail / bow triangle pointing up
      const dSail = sdTriangle(x, y, 0, -0.27, -0.17, 0.08, 0.17, 0.08);
      const sailAlpha = 1 - smoothstep(-aa, aa, dSail);
      if (sailAlpha > 0) {
        const shade = x > 0 ? 0.85 : 1.0;
        r = mix(r, 238 * shade, sailAlpha);
        g = mix(g, 248 * shade, sailAlpha);
        b = mix(b, 251 * shade, sailAlpha);
      }

      // Center mast line cut inside sail
      const dMast = sdSegment(x, y, 0, -0.19, 0, 0.08) - 0.014;
      const mastAlpha = 1 - smoothstep(-aa, aa, dMast);
      if (mastAlpha > 0) {
        r = mix(r, 11, mastAlpha);
        g = mix(g, 41, mastAlpha);
        b = mix(b, 58, mastAlpha);
      }

      // Two teal ocean wave arcs below the sail
      const wave1Y = 0.16 + 0.032 * Math.sin(x * 13.5);
      const dWave1 = Math.max(Math.abs(y - wave1Y) - 0.026, Math.abs(x) - 0.30);
      const w1Alpha = 1 - smoothstep(-aa, aa, dWave1);
      if (w1Alpha > 0) {
        r = mix(r, 85, w1Alpha);
        g = mix(g, 213, w1Alpha);
        b = mix(b, 198, w1Alpha);
      }

      const wave2Y = 0.25 + 0.028 * Math.sin(x * 13.5 + 0.7);
      const dWave2 = Math.max(Math.abs(y - wave2Y) - 0.021, Math.abs(x) - 0.24);
      const w2Alpha = 1 - smoothstep(-aa, aa, dWave2);
      if (w2Alpha > 0) {
        r = mix(r, 89, w2Alpha * 0.9);
        g = mix(g, 185, w2Alpha * 0.9);
        b = mix(b, 232, w2Alpha * 0.9);
      }

      const idx = (py * size + px) * 4;
      rgba[idx] = Math.round(clamp(r, 0, 255));
      rgba[idx + 1] = Math.round(clamp(g, 0, 255));
      rgba[idx + 2] = Math.round(clamp(b, 0, 255));
      rgba[idx + 3] = a;
    }
  }

  return encodePng(size, size, rgba);
}

const outImages = path.join(ROOT, "static", "images");
fs.mkdirSync(outImages, { recursive: true });

fs.writeFileSync(path.join(outImages, "pwa-192x192.png"), renderMarineIcon(192, { maskable: false, rounded: true }));
fs.writeFileSync(path.join(outImages, "pwa-512x512.png"), renderMarineIcon(512, { maskable: false, rounded: true }));
fs.writeFileSync(path.join(outImages, "pwa-maskable-512x512.png"), renderMarineIcon(512, { maskable: true, rounded: false }));
fs.writeFileSync(path.join(ROOT, "static", "apple-touch-icon.png"), renderMarineIcon(180, { maskable: false, rounded: false }));

console.log("Generated PNG mobile icons: pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png, apple-touch-icon.png");
