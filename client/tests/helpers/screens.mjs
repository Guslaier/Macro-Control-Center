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

export const GAME = { yellow: [240, 190, 60], green: [90, 210, 120], red: [230, 70, 70] };
/** Where the parts of the panel of drawGame are, seen from its corner, at scale 1 */
export const PANEL = {
  title: { x: 10, y: 8, w: 120, h: 16 }, bar: { x: 12, y: 178, w: 216, h: 10 }, column: { x: 20, y: 36, w: 24, h: 130 }, radar: { x: 90, y: 40, w: 100, h: 100 }, small: { x: 48, y: 36, w: 36, h: 130 }
};
/**
 * A window with look-alike buttons and a game panel in front of them: a yellow bar, and a column with
 * a green box and a small red mark. `radar` shows something large whose small copy moves in the column
 * next to it. All numbers are 0 to 100, from the left or from the bottom.
 */
export function drawGame({ bar = 50, box = 30, mark = 70, copy = 50, at = { x: 520, y: 40 }, scale = 1, hidden = false, look = 1 } = {}) {
  const c = drawWindow();
  if (hidden) return c;
  const s = (v) => Math.round(v * scale);
  const put = (r, color) => c.rect(at.x + s(r.x), at.y + s(r.y), Math.max(1, s(r.w)), Math.max(1, s(r.h)), color);
  put({ x: 0, y: 0, w: 240, h: 200 }, [24, 27, 34]);
  const letters = random(77);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 30; i++) if (letters() > 0.5) put({ x: PANEL.title.x + i * 4, y: PANEL.title.y + j * 4, w: 4, h: 4 }, [225, 228, 235]);
  const { bar: b, column: k, radar: r, small: m } = PANEL;
  put({ x: b.x - 2, y: b.y - 2, w: b.w + 4, h: b.h + 4 }, [90, 96, 110]);
  put(b, [40, 44, 54]);
  if (bar > 0) put({ ...b, w: (b.w * bar) / 100 }, GAME.yellow);
  put(k, [40, 44, 54]);
  put({ x: k.x, y: k.y + k.h * (1 - box / 100) - 14, w: k.w, h: 28 }, GAME.green);
  put({ x: k.x + 4, y: k.y + k.h * (1 - mark / 100) - 3, w: 16, h: 6 }, GAME.red);
  put(m, [34, 48, 70]);
  put(r, [34, 48, 70]);
  // A shape in three colors, large and small
  const shape = random(300 + look);
  const isEdge = (i) => i < 4 || i > 11 || i % 4 === 0 || i % 4 === 3; // so that it fills its square
  const cells = Array.from({ length: 16 }, (_, i) => (shape() > 0.45 || isEdge(i) ? [[250, 150, 60], [250, 235, 210], [60, 30, 20]][Math.floor(shape() * 3)] : null));
  const draw = (x, y, cell) => cells.forEach((color, i) => color && put({ x: x + (i % 4) * cell, y: y + Math.floor(i / 4) * cell, w: cell, h: cell }, color));
  draw(r.x + 18, r.y + 18, 16);
  draw(m.x + 2, m.y + m.h * (1 - copy / 100) - 16, 8);
  return c;
}
