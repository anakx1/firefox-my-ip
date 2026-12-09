// Packages the extension into a .xpi (zip) with zero dependencies.
// Usage: node tools/build-xpi.mjs
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

if (pkg.version !== manifest.version) {
  throw new Error(
    `Version mismatch: package.json is ${pkg.version} but manifest.json is ${manifest.version}`
  );
}

// Only ship what Firefox needs at runtime. Directories are walked recursively,
// so new modules under these trees are packaged automatically.
const ENTRIES = ["manifest.json", "background", "modules", "ui", "popup", "dashboard", "settings", "diagnostics", "privacy", "history", "network-tools", "icons"];

function requireFile(path, label) {
  if (typeof path !== "string" || !existsSync(join(root, path))) {
    throw new Error(`Missing ${label} referenced by manifest.json: ${path}`);
  }
}

for (const script of manifest.background?.scripts ?? []) {
  requireFile(script, "background script");
}
if (manifest.background?.page) requireFile(manifest.background.page, "background page");
requireFile(manifest.action?.default_popup, "popup page");
for (const icon of Object.values(manifest.action?.default_icon ?? {})) {
  requireFile(icon, "toolbar icon");
}
for (const icon of Object.values(manifest.icons ?? {})) requireFile(icon, "icon");

for (const entry of ENTRIES) {
  if (!existsSync(join(root, entry))) {
    throw new Error(`Packaging entry does not exist: ${entry}`);
  }
}

const outDir = join(root, "dist");
const outFile = join(outDir, `my-ip-${manifest.version}.xpi`);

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

function collect(entry) {
  const full = join(root, entry);
  if (statSync(full).isDirectory()) {
    return readdirSync(full)
      .sort()
      .flatMap((name) => collect(join(entry, name)));
  }
  return [full];
}

const files = ENTRIES.flatMap(collect).map((full) => ({
  full,
  name: relative(root, full).split("\\").join("/")
}));

const now = new Date();
const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

const locals = [];
const centrals = [];
let offset = 0;

for (const { full, name } of files) {
  const data = readFileSync(full);
  const deflated = deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const payload = useDeflate ? deflated : data;
  const method = useDeflate ? 8 : 0;
  const checksum = crc32(data);
  const nameBuf = Buffer.from(name, "utf8");

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(dosTime, 10);
  local.writeUInt16LE(dosDate, 12);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);

  locals.push(local, nameBuf, payload);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt16LE(dosTime, 12);
  central.writeUInt16LE(dosDate, 14);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(payload.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(offset, 42);

  centrals.push(central, nameBuf);
  offset += local.length + nameBuf.length + payload.length;
}

const centralBuf = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(0, 4);
end.writeUInt16LE(0, 6);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralBuf.length, 12);
end.writeUInt32LE(offset, 16);
end.writeUInt16LE(0, 20);

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, Buffer.concat([...locals, centralBuf, end]));
console.log(`packaged ${files.length} files -> ${outFile}`);
