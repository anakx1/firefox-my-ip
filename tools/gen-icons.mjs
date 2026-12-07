// Generates the extension icons as PNGs with zero dependencies.
// Usage: node tools/gen-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "icons");

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter: none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ];
}

const TOP = [79, 155, 255];
const BOTTOM = [29, 78, 216];
const LINE = [255, 255, 255];

function render(size) {
  const samples = 4;
  const rgba = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const radius = size * 0.46;
  const halfLine = 0.055; // line half-thickness, normalized to radius
  const parallels = [0.34, 0.68];
  const meridians = [0.5, 0.83];

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = px + (sx + 0.5) / samples;
          const y = py + (sy + 0.5) / samples;
          const u = (x - c) / radius;
          const v = (y - c) / radius;

          if (u * u + v * v > 1) continue;

          let color = mix(TOP, BOTTOM, Math.min(1, Math.max(0, (v + 1) / 2)));
          let onLine = false;

          for (const p of parallels) {
            if (Math.abs(Math.abs(v) - p) < halfLine) onLine = true;
          }
          for (const m of meridians) {
            const d = Math.sqrt((u / m) ** 2 + v * v);
            if (Math.abs(d - 1) < halfLine) onLine = true;
          }
          if (onLine) color = mix(color, LINE, 0.92);

          r += color[0];
          g += color[1];
          b += color[2];
          a += 255;
        }
      }

      const total = samples * samples;
      const i = (py * size + px) * 4;
      rgba[i] = Math.round(r / total);
      rgba[i + 1] = Math.round(g / total);
      rgba[i + 2] = Math.round(b / total);
      rgba[i + 3] = Math.round(a / total);
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 96, 128]) {
  const file = join(outDir, `ip-${size}.png`);
  writeFileSync(file, render(size));
  console.log(`wrote ${file}`);
}
