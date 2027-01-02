// What the recordings screen and the AI tools do with a recorded run. No UI in here.
import { keyName, resolveKey } from './keyCatalog.js';
import { t } from './language.js';

const MAX_POINTS = 700;
const BUTTONS = { 1: 'MOUSE_LEFT', 2: 'MOUSE_RIGHT', 4: 'MOUSE_MIDDLE' };

/** What live control held. The helper writes mouse buttons as negative numbers. */
export const heldName = (code) => keyName(resolveKey(code < 0 ? BUTTONS[-code] : code));

/** Live control notes its keys as "key 97 down" or "mouse 2 up" */
export function eventText({ text }) {
  const m = /^(key|mouse) (\d+) (down|up)$/.exec(text);
  if (!m) return text;
  const name = heldName(m[1] === 'mouse' ? -m[2] : Number(m[2]));
  return m[3] === 'down' ? t('Hold {0}', name) : t('Release {0}', name);
}

/** Keeps the highest and the lowest point of each stretch, so that short peaks stay visible */
export function thinOut(points, max = MAX_POINTS) {
  if (points.length <= max) return points;
  const size = Math.ceil(points.length / (max / 2));
  const out = [];
  for (let i = 0; i < points.length; i += size) {
    const part = points.slice(i, i + size);
    const low = part.reduce((a, b) => (b.v < a.v ? b : a));
    const high = part.reduce((a, b) => (b.v > a.v ? b : a));
    out.push(...(low === high ? [low] : low.t < high.t ? [low, high] : [high, low]));
  }
  return out;
}

/** name -> [{ t, v }] with every moment at which it was seen; `v` is null where it was not */
export function linesOf(rows) {
  const lines = new Map();
  for (const { t, v, seen } of rows) {
    for (const [name, value] of Object.entries(v)) {
      if (!lines.has(name)) lines.set(name, []);
      lines.get(name).push({ t, v: seen.includes(name) ? value : null });
    }
  }
  return lines;
}

/** Stretches of a line without gaps, each one thinned out */
export function stretches(points, max = MAX_POINTS) {
  const parts = [[]];
  for (const p of points) {
    if (p.v !== null) parts.at(-1).push(p);
    else if (parts.at(-1).length) parts.push([]);
  }
  const full = parts.filter((p) => p.length);
  const total = full.reduce((n, p) => n + p.length, 0);
  return full.map((p) => thinOut(p, Math.max(4, Math.round((max * p.length) / total))));
}

/** code -> [[from, to]] in milliseconds */
export function heldSpans(rows) {
  const spans = new Map();
  const open = new Map();
  let last = 0;
  for (const { t, held } of rows) {
    if (!held) continue;
    for (const code of held) if (!open.has(code)) open.set(code, t);
    for (const [code, from] of open) {
      if (held.includes(code)) continue;
      if (!spans.has(code)) spans.set(code, []);
      spans.get(code).push([from, t]);
      open.delete(code);
    }
    last = t;
  }
  for (const [code, from] of open) spans.set(code, [...(spans.get(code) || []), [from, last]]);
  return spans;
}

/** The last one that is not later than `t`, from a list sorted by time */
export function lastBefore(list, t, timeOf = (x) => x.t) {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timeOf(list[middle]) <= t) low = middle + 1;
    else high = middle;
  }
  return low ? list[low - 1] : null;
}
