// Learns from recorded live control how a value moves, and tries other numbers for a "follow" rule
// on the same target. No UI, no screen.
import { evaluate } from './formula.js';
import { compileFor, ruleFormulas } from './flowModel.js';

const STEP = 1 / 60;
const MIN_LOOKS = 60;
const SMOOTH = Math.exp(-STEP / 0.028); // the same smoothing of the speed as in Live.cs
const LOOK = 0.03; // seconds from the screen to a key
const MAX_SECONDS = 90; // of a recording that are played again

/** Least squares for y = a·x1 + b·x2 + c·x3 */
function fit(rows) {
  const A = Array.from({ length: 3 }, () => [0, 0, 0, 0]);
  for (const { x, y } of rows) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) A[i][j] += x[i] * x[j];
      A[i][3] += x[i] * y;
    }
  }
  for (let i = 0; i < 3; i++) A[i][i] += 1e-6;
  for (let i = 0; i < 3; i++) {
    const p = [...A.keys()].slice(i).reduce((a, b) => (Math.abs(A[b][i]) > Math.abs(A[a][i]) ? b : a));
    [A[i], A[p]] = [A[p], A[i]];
    for (let j = 0; j < 3; j++) {
      if (j === i) continue;
      const k = A[j][i] / A[i][i];
      for (let c = i; c < 4; c++) A[j][c] -= k * A[i][c];
    }
  }
  return A.map((row, i) => row[3] / row[i]);
}

const at = (points, t) => {
  let [low, high] = [0, points.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (points[middle].t <= t) low = middle;
    else high = middle;
  }
  const [a, b] = [points[low], points[high]];
  return b.t === a.t ? a.v : a.v + (b.v - a.v) * Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
};

/** The pieces of a recording without gaps: [[{ t, v: {name: number}, isHeld }]] in seconds */
function piecesOf(rows, names, code) {
  const pieces = [[]];
  for (const { t, v, seen, held } of rows) {
    const isGood = held && names.every((n) => seen.includes(n));
    const last = pieces.at(-1).at(-1);
    if (last && (!isGood || t / 1000 - last.t > 0.25)) pieces.push([]);
    if (isGood && !(last && t / 1000 <= last.t)) pieces.at(-1).push({ t: t / 1000, v, isHeld: held.includes(code) });
  }
  return pieces.filter((p) => p.length >= 20);
}

/**
 * How a value moves: { held, free, drag, delay } — acceleration with and without the key (per s²), how
 * much of its speed it loses per second, and how long after a key something happens. \`error\` is how far
 * a prediction of 0.3 s is off on average.
 */
export function learn(pieces, name) {
  let best = null;
  for (let delay = 0; delay <= 0.16; delay += 0.02) {
    const rows = [];
    for (const piece of pieces) {
      const line = piece.map((p) => ({ t: p.t, v: p.v[name] }));
      const keys = piece.map((p) => ({ t: p.t, v: p.isHeld ? 1 : 0 }));
      for (let t = piece[0].t + 0.2; t < piece.at(-1).t - 0.1; t += 1 / 30) {
        const [a, b, c] = [at(line, t - 0.07), at(line, t), at(line, t + 0.07)];
        if (Math.min(a, b, c) < 3 || Math.max(a, b, c) > 97) continue; // it is stopped at the ends
        const isHeld = at(keys, t - delay) > 0.5;
        rows.push({ x: [isHeld ? 1 : 0, isHeld ? 0 : 1, (c - a) / 0.14], y: (c - 2 * b + a) / 0.0049 });
      }
    }
    if (rows.length < MIN_LOOKS || !rows.some((r) => r.x[0]) || !rows.some((r) => r.x[1])) continue;
    const [held, free, k] = fit(rows);
    const model = { held, free, drag: Math.max(0, -k), delay };
    const error = check(pieces, name, model);
    if (!best || error < best.error) best = { ...model, error };
  }
  return best;
}

function move(state, isHeld, m, dt) {
  state.speed += ((isHeld ? m.held : m.free) - m.drag * state.speed) * dt;
  state.v += state.speed * dt;
  if (state.v <= 0 || state.v >= 100) {
    state.v = Math.max(0, Math.min(100, state.v));
    state.speed = 0;
  }
}

function check(pieces, name, m) {
  let [sum, n] = [0, 0];
  for (const piece of pieces) {
    const line = piece.map((p) => ({ t: p.t, v: p.v[name] }));
    const keys = piece.map((p) => ({ t: p.t, v: p.isHeld ? 1 : 0 }));
    for (let t = piece[0].t + 0.2; t < piece.at(-1).t - 0.3; t += 0.1) {
      const state = { v: at(line, t), speed: (at(line, t + 0.03) - at(line, t - 0.07)) / 0.1 };
      for (let s = 0; s < 0.3; s += STEP) move(state, at(keys, t + s - m.delay) > 0.5, m, STEP);
      sum += Math.abs(state.v - at(line, t + 0.3));
      n += 1;
    }
  }
  return n ? sum / n : Infinity;
}

/** What the others did, at every step: what can be known about them then, and where they really are */
function prepare(piece, names, aim) {
  const lines = Object.fromEntries(names.map((n) => [n, piece.map((p) => ({ t: p.t, v: p.v[n] }))]));
  const speed = Object.fromEntries(names.map((n) => [n, 0]));
  const steps = [];
  for (let t = piece[0].t + 0.15; t < piece.at(-1).t; t += STEP) {
    const known = {};
    for (const n of names) {
      const v = at(lines[n], t - LOOK);
      speed[n] = SMOOTH * speed[n] + (1 - SMOOTH) * ((v - at(lines[n], t - LOOK - STEP)) / STEP);
      known[n] = { v, speed: speed[n] };
    }
    steps.push({ known, want: evaluate(aim, { value: (n) => (n in lines ? at(lines[n], t) : 0) }) });
  }
  return { steps, isHeld: piece[0].isHeld };
}

/** Plays the target of the recording again with this rule */
function play(flow, rule, prepared, model, within) {
  const { on, off } = ruleFormulas(rule);
  const [onSteps, offSteps] = [on, off].map((f) => compileFor(flow, f, true).steps);
  const late = Math.round(LOOK / STEP);
  const delay = Math.round(model.delay / STEP);
  let [inside, all, distance, changes] = [0, 0, 0, 0];
  for (const { steps, isHeld: first } of prepared) {
    const state = { v: steps[0]?.known[rule.value]?.v ?? 50, speed: 0 };
    const past = [];
    const keys = [];
    let isHeld = first;
    let speed = 0;
    for (const { known, want } of steps) {
      past.push(state.v);
      const seen = past[Math.max(0, past.length - 1 - late)];
      speed = SMOOTH * speed + (1 - SMOOTH) * ((seen - past[Math.max(0, past.length - 2 - late)]) / STEP);
      const now = (n) => (n === rule.value ? { v: seen, speed } : known[n] || { v: 0, speed: 0 });
      const how = {
        value: (n) => now(n).v,
        about: (what, n, s = 0) => (what === 'speed' ? now(n).speed : what === 'ahead' ? now(n).v + now(n).speed * (s + LOOK) : what === 'seen' ? 1 : 0)
      };
      const next = isHeld ? !evaluate(offSteps, how) : !!evaluate(onSteps, how);
      if (next !== isHeld) changes += 1;
      isHeld = next;
      keys.push(isHeld);
      move(state, keys[Math.max(0, keys.length - 1 - delay)], model, STEP);
      const d = Math.abs(state.v - want);
      all += 1;
      distance += d;
      if (d <= within) inside += 1;
    }
  }
  const round = (v) => Math.round(v * 10) / 10;
  return { onTarget: round((100 * inside) / all), averageDistance: round(distance / all), changesPerSecond: round(changes / (all * STEP)) };
}

const WIDE = { lead: [60, 100, 140, 180, 220, 280, 350], targetLead: [0, 80, 160], shift: [-2, 0, 2], dead: [0.8, 1.5, 3] };
const MAX_TRIES = 250;

/** Every combination of { field: [settings] } */
export function combinations(vary) {
  return Object.entries(vary).reduce((list, [field, settings]) => list.flatMap((one) => settings.map((s) => ({ ...one, [field]: s }))), [{}]);
}

/**
 * { model, asRecorded, present, best: [{ …settings, onTarget, averageDistance, changesPerSecond }] } or { error }
 * `breathe` is waited for now and then, so that the app stays awake meanwhile.
 */
export async function simulate(flow, rule, rows, code, { vary = WIDE, within = 8, breathe = async () => {} } = {}) {
  const target = compileFor(flow, rule.target, true);
  if (!target.ok) return { error: target.error };
  const names = [...new Set([rule.value, ...target.names])];
  let left = MAX_SECONDS;
  const pieces = piecesOf(rows, names, code).filter((p) => (left -= p.at(-1).t - p[0].t) > 0 || left + p.at(-1).t - p[0].t > MAX_SECONDS / 2);
  const looks = pieces.reduce((n, p) => n + p.length, 0);
  if (looks < MIN_LOOKS) return { error: `There are only ${looks} looks in a row with ${names.join(' and ')} in this recording. A longer one is needed.` };
  const model = learn(pieces, rule.value);
  if (!model) return { error: 'The key was never pressed, or always, so nothing can be learned from this recording.' };
  const tries = combinations(vary);
  if (tries.length > MAX_TRIES) return { error: `That are ${tries.length} combinations. ${MAX_TRIES} are possible at once.` };
  await breathe();

  let [inside, all] = [0, 0];
  for (const p of pieces.flat()) {
    const want = evaluate(target.steps, { value: (n) => p.v[n] ?? 0 });
    all += 1;
    if (Math.abs(p.v[rule.value] - want) <= within) inside += 1;
  }
  const round = (v) => Math.round(v * 100) / 100;
  const prepared = pieces.map((p) => prepare(p, names, target.steps));
  const test = (fields) => play(flow, { ...rule, ...fields }, prepared, model, within);
  const results = [];
  for (const fields of tries) {
    results.push({ ...fields, ...test(fields) });
    await breathe();
  }
  results.sort((a, b) => b.onTarget - a.onTarget || a.averageDistance - b.averageDistance);
  return {
    model: { whileHeld: round(model.held), whileFree: round(model.free), slowsDown: round(model.drag), delayMs: Math.round(model.delay * 1000), predictionOff: round(model.error) },
    asRecorded: { onTarget: Math.round((1000 * inside) / all) / 10, seconds: round(pieces.reduce((s, p) => s + p.at(-1).t - p[0].t, 0)) },
    present: test({}),
    best: results.slice(0, 8),
    worst: results.at(-1)
  };
}
