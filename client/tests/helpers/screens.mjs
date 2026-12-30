// Draws simple test screens and saves them as PNG, without any extra packages.
import zlib from 'node:zlib';

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};

export class Canvas {
  constructor(w, h, color) {
    this.w = w;
    this.h = h;
    this.px = Buffer.alloc(w * h * 3);
    this.rect(0, 0, w, h, color);
  }

  rect(x, y, w, h, [r, g, b]) {
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) {
        const o = (j * this.w + i) * 3;
        this.px[o] = r;
        this.px[o + 1] = g;
        this.px[o + 2] = b;
      }
    }
  }

  crop({ x, y, w, h }) {
    const out = new Canvas(w, h, [0, 0, 0]);
    for (let j = 0; j < h; j++) this.px.copy(out.px, j * w * 3, ((y + j) * this.w + x) * 3, ((y + j) * this.w + x + w) * 3);
    return out;
  }

  png() {
    const raw = Buffer.alloc((this.w * 3 + 1) * this.h);
    for (let y = 0; y < this.h; y++) this.px.copy(raw, y * (this.w * 3 + 1) + 1, y * this.w * 3, (y + 1) * this.w * 3);
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.w, 0);
    head.writeUInt32BE(this.h, 4);
    head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
  }
}

const random = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** Where button n is. Every button has the same frame and different "letters" in it. */
export const buttonBox = (n, scale = 1) => ({ x: (30 + (n % 5) * 160) * scale, y: (30 + Math.floor(n / 5) * 90) * scale, w: 110 * scale, h: 32 * scale });
export const iconBox = (n, scale = 1) => ({ x: (30 + (n % 5) * 160) * scale, y: (68 + Math.floor(n / 5) * 90) * scale, w: 24 * scale, h: 24 * scale });

/** A window with 20 look-alike buttons, each with its own small icon below it */
export function drawWindow({ dark = false, scale = 1, without = [], withoutIcon = [], tint = null } = {}) {
  const c = new Canvas(840 * scale, 400 * scale, dark ? [28, 31, 38] : [244, 245, 248]);
  const ink = dark ? [226, 229, 235] : [30, 33, 40];
  const face = tint || (dark ? [58, 64, 78] : [218, 223, 232]);
  const edge = dark ? [96, 104, 122] : [150, 158, 172];
  for (let n = 0; n < 20; n++) {
    if (!without.includes(n)) {
      const { x, y, w, h } = buttonBox(n, scale);
      c.rect(x, y, w, h, edge);
      c.rect(x + scale, y + scale, w - 2 * scale, h - 2 * scale, face);
      const rnd = random(n + 11);
      for (let letter = 0; letter < 7; letter++) {
        for (let j = 0; j < 5; j++) for (let i = 0; i < 4; i++) if (rnd() > 0.5) c.rect(x + (18 + letter * 11 + i * 2) * scale, y + (11 + j * 2) * scale, 2 * scale, 2 * scale, ink);
      }
    }
    if (!withoutIcon.includes(n)) {
      const { x, y } = iconBox(n, scale);
      const rnd = random(n + 501);
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) if (rnd() > 0.55) c.rect(x + i * 3 * scale, y + j * 3 * scale, 3 * scale, 3 * scale, ink);
    }
  }
  return c;
}
