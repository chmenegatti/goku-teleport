// Gera os ícones PNG proceduralmente (orbe de energia azul) sem dependências.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const dx = (x - c) / (size / 2);
      const dy = (y - c) / (size / 2);
      const d = Math.hypot(dx, dy);
      const core = Math.max(0, 1 - d / 0.35);
      const glow = Math.max(0, 1 - d / 0.98) ** 1.6;
      // dois "dedos" estilizados (barras claras) no centro-alto
      const finger = Math.abs(dx + 0.07) < 0.06 || Math.abs(dx - 0.07) < 0.06 ? (dy > -0.55 && dy < 0.15 ? 0.9 : 0) : 0;
      const r = Math.min(255, 30 * glow + 225 * core + 200 * finger * glow);
      const g = Math.min(255, 120 * glow + 135 * core + 220 * finger * glow);
      const b = Math.min(255, 255 * glow + 40 * core + 255 * finger * glow);
      const a = Math.min(255, 255 * Math.max(glow * 1.25, core));
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = process.argv[2] ?? 'dist/icons';
mkdirSync(outDir, { recursive: true });
for (const s of [16, 32, 48, 128]) writeFileSync(`${outDir}/${s}.png`, icon(s));
