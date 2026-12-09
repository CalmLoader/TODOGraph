import { deflateSync } from 'zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function blendPixel(
  pixels: Uint8Array,
  idx: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  const alpha = Math.max(0, Math.min(1, a));
  if (alpha <= 0) return;
  const dstA = pixels[idx + 3] / 255;
  const outA = alpha + dstA * (1 - alpha);
  if (outA <= 0) return;
  pixels[idx] = Math.round((r * alpha + pixels[idx] * dstA * (1 - alpha)) / outA);
  pixels[idx + 1] = Math.round((g * alpha + pixels[idx + 1] * dstA * (1 - alpha)) / outA);
  pixels[idx + 2] = Math.round((b * alpha + pixels[idx + 2] * dstA * (1 - alpha)) / outA);
  pixels[idx + 3] = Math.round(outA * 255);
}

/**
 * Generates a crisp anti-aliased RGBA PNG representing the TODOGraph
 * circular segmented progress ring emblem.
 */
export function createTrayIconPng(size = 64): Buffer {
  const pixels = new Uint8Array(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const bgRadius = size * 0.47;
  const ringRadius = size * 0.305;
  const ringHalfWidth = size * 0.085;
  const dotRadius = size * 0.085;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      const idx = (y * size + x) * 4;

      // Dark slate circular badge background
      const bgAlpha = Math.max(0, Math.min(1, bgRadius - dist + 0.7));
      if (bgAlpha > 0) {
        blendPixel(pixels, idx, 15, 23, 42, bgAlpha);
      }

      // Subtle outer rim highlight
      const rimDist = Math.abs(dist - (bgRadius - 0.8));
      const rimAlpha = Math.max(0, Math.min(1, 1.1 - rimDist)) * 0.35;
      if (rimAlpha > 0) {
        blendPixel(pixels, idx, 148, 163, 184, rimAlpha);
      }

      // Segmented progress ring (Sky, Emerald, Violet arcs with crisp gaps)
      const ringEdge = ringHalfWidth - Math.abs(dist - ringRadius);
      const ringAlpha = Math.max(0, Math.min(1, ringEdge + 0.7));
      if (ringAlpha > 0) {
        // Angle in degrees starting from top (12 o'clock), clockwise [0, 360)
        const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360;
        if (angle >= 8 && angle <= 148) {
          // Sky blue (#38BDF8)
          blendPixel(pixels, idx, 56, 189, 248, ringAlpha);
        } else if (angle >= 164 && angle <= 262) {
          // Emerald (#34D399)
          blendPixel(pixels, idx, 52, 211, 153, ringAlpha);
        } else if (angle >= 278 && angle <= 352) {
          // Violet (#A78BFA)
          blendPixel(pixels, idx, 167, 139, 250, ringAlpha);
        } else {
          // Subtle track in gaps
          blendPixel(pixels, idx, 51, 65, 85, ringAlpha * 0.55);
        }
      }

      // Center indicator dot
      const dotAlpha = Math.max(0, Math.min(1, dotRadius - dist + 0.6));
      if (dotAlpha > 0) {
        blendPixel(pixels, idx, 241, 245, 249, dotAlpha);
      }
    }
  }

  // Build PNG scanlines (filter byte 0 per row)
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}
