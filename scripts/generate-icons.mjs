import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUTPUT_DIR = path.resolve(process.cwd(), 'web/public/icons');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// Minimal pure-Node PNG encoder (zero native dependencies)
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgbaPixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // no filter
    rgbaPixels.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function insideRoundedRect(x, y, size, radius) {
  if (x < radius && y < radius) {
    return (x - radius) ** 2 + (y - radius) ** 2 <= radius ** 2;
  }
  if (x > size - radius && y < radius) {
    return (x - (size - radius)) ** 2 + (y - radius) ** 2 <= radius ** 2;
  }
  if (x < radius && y > size - radius) {
    return (x - radius) ** 2 + (y - (size - radius)) ** 2 <= radius ** 2;
  }
  if (x > size - radius && y > size - radius) {
    return (x - (size - radius)) ** 2 + (y - (size - radius)) ** 2 <= radius ** 2;
  }
  return x >= 0 && y >= 0 && x <= size && y <= size;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(size, maskable = false) {
  const pixels = Buffer.alloc(size * size * 4);
  const pad = maskable ? size * 0.14 : size * 0.04;
  const inner = size - pad * 2;
  const radius = maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;

      if (!maskable && !insideRoundedRect(x, y, size, radius)) {
        pixels[idx + 3] = 0;
        continue;
      }

      // Background subtle dark-navy gradient
      const t = (x * 0.4 + y * 0.6) / size;
      let r = Math.round(9 + t * 8);
      let g = Math.round(13 + t * 14);
      let b = Math.round(24 + t * 24);

      // Normalized coordinates within icon safe zone [-1, 1]
      const nx = (x - pad - inner / 2) / (inner / 2);
      const ny = (y - pad - inner / 2) / (inner / 2);

      // Subtle glowing halo behind shield
      const radial = Math.hypot(nx, ny);
      if (radial < 0.85) {
        const glow = (1 - radial / 0.85) ** 2 * 0.22;
        r = Math.min(255, Math.round(r + 56 * glow));
        g = Math.min(255, Math.round(g + 189 * glow));
        b = Math.min(255, Math.round(b + 248 * glow));
      }

      // Shield outer stroke (rounded hexagon-shield)
      const shieldTop = -0.58;
      const shieldMid = 0.05;
      const shieldBot = 0.62;
      const shieldHalfW = 0.52;
      const d1 = distToSegment(nx, ny, 0, shieldTop, shieldHalfW, -0.34);
      const d2 = distToSegment(nx, ny, shieldHalfW, -0.34, shieldHalfW * 0.86, shieldMid);
      const d3 = distToSegment(nx, ny, shieldHalfW * 0.86, shieldMid, 0, shieldBot);
      const d4 = distToSegment(nx, ny, 0, shieldBot, -shieldHalfW * 0.86, shieldMid);
      const d5 = distToSegment(nx, ny, -shieldHalfW * 0.86, shieldMid, -shieldHalfW, -0.34);
      const d6 = distToSegment(nx, ny, -shieldHalfW, -0.34, 0, shieldTop);
      const shieldEdge = Math.min(d1, d2, d3, d4, d5, d6);

      if (shieldEdge < 0.065) {
        r = 56;
        g = 189;
        b = 248;
      }

      // Approval checkmark inside shield
      const c1 = distToSegment(nx, ny, -0.22, 0.02, -0.05, 0.20);
      const c2 = distToSegment(nx, ny, -0.05, 0.20, 0.26, -0.18);
      if (Math.min(c1, c2) < 0.072) {
        r = 52;
        g = 211;
        b = 153;
      }

      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }

  return encodePng(size, size, pixels);
}

const targets = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: true }
];

for (const target of targets) {
  const png = renderIcon(target.size, target.maskable);
  const fullPath = path.join(OUTPUT_DIR, target.file);
  fs.writeFileSync(fullPath, png);
  console.log(`Generated ${path.relative(process.cwd(), fullPath)} (${png.length} bytes)`);
}

const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect width="128" height="128" rx="28" fill="#0B1120"/>
  <path d="M64 20L98 35V65C98 86 82.5 101.5 64 108C45.5 101.5 30 86 30 65V35L64 20Z" stroke="#38BDF8" stroke-width="6" stroke-linejoin="round"/>
  <path d="M48 64L59 75L81 51" stroke="#34D399" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
fs.writeFileSync(path.join(OUTPUT_DIR, 'icon.svg'), svgContent, 'utf8');
console.log('Generated web/public/icons/icon.svg');
