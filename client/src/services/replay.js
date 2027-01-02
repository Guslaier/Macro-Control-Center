// Tries a whole flow on the pictures of a recording: what it would have done, and when. Nothing is
// pressed and no game is needed. The pictures cannot answer to what the flow does, so wherever the
// recorded run pressed the same thing a moment later, it goes on from there.
import { evaluate } from './formula.js';
import { COLOR_KINDS, normalizeFlow, sensorProblem, toSensors, walk } from './flowModel.js';
import { FlowRunner } from './flowRunner.js';
import { lastBefore } from './recordings.js';
import { resolveKey } from './keyCatalog.js';
import { t } from './language.js';

const LOOK_MS = 35;        // what a look at a real window takes
const AHEAD = 8;           // pictures that are read at once
const JOIN_MS = 2500;      // the recorded run pressed the same so much later: go on from there
const FRESH_MS = 120;      // what the recorded run has read so shortly before is still true
const SPEED_MS = 300;      // without seeing a value for this long, its old speed means nothing
const MAX_LINES = 400;
const PRESSES = new Set(['KEY', 'CLICK', 'DRAG', 'SCROLL', 'MACRO']);

/** What a block presses, the same for the same key in two flows */
const keyOf = (b) => (b.type === 'KEY' ? b.key : b.type === 'CLICK' || b.type === 'DRAG' ? `MOUSE_${b.button.toUpperCase()}` : null);
const signOf = (b) => `${b.type} ${b.action || ''} ${keyOf(b) !== null ? resolveKey(keyOf(b)).code : b.macroId || Math.sign(b.amount)}`;

/** The blocks that press something, as far as `isWanted` says so: id -> what */
function pressingIn(flow, isWanted = () => true) {
  const ids = new Map();
  if (flow) walk(flow, (b) => { if (PRESSES.has(b.type) && isWanted(b)) ids.set(b.id, signOf(b)); });
  return ids;
}
const onlyFrom = (ids, events) => events.filter((e) => e.type === 'do' && ids.has(e.blockId));

/** When the recorded run had live control with the same keys: [{ from, to, isInTime, sign }] */
function livesOf(events, flow) {
  const signs = new Map();
  if (flow) walk(flow, (b) => { if (b.type === 'LIVE') signs.set(b.id, liveSign(b)); });
  const lives = [];
  events.forEach((e, i) => {
    if (e.type !== 'do' || !signs.has(e.blockId)) return;
    const end = events.slice(i + 1).find((o) => o.blockId === e.blockId && (o.type === 'yes' || o.type === 'no'));
    if (end) lives.push({ from: e.t, to: end.t, isInTime: end.type === 'yes', sign: signs.get(e.blockId) });
  });
  return lives;
}
const liveSign = (b) => b.rules.map((r) => `${r.kind} ${resolveKey(r.key).code}`).sort().join();

/** What live control would hold, as far as so few pictures can tell */
function liveOf(plan, startedAt) {
  const seen = new Map(); // name -> the last two readings { t, v }
  const values = new Map(); // name -> the last number, also when nothing is seen any more: a share is 0 then
  const rules = plan.rules.map((rule) => ({ ...rule, isDown: !!rule.at, isDone: false, hits: 0 }));
  let hits = 0;
  return {
    startedAt,
    /** One more picture. Answers why it ended, or null. */
    look(readings, now, events, sure) {
      for (const [name, { value, seen: isSeen }] of Object.entries(readings)) {
        if (value === null) continue;
        values.set(name, value);
        if (isSeen) seen.set(name, [...(seen.get(name) || []).slice(-1), { t: now, v: value }]);
      }
      const about = (what, name, more) => {
        const last = seen.get(name)?.at(-1);
        const [a, b] = seen.get(name) || [];
        const speed = b && now - b.t < SPEED_MS && b.t > a.t ? (b.v - a.v) / ((b.t - a.t) / 1000) : 0;
        if (what === 'seen') return Number(last?.t === now);
        if (what === 'age') return (now - (last?.t ?? startedAt)) / 1000;
        if (what === 'speed') return speed;
        if (what === 'ahead') return value(name) + speed * more;
        const left = more - value(name);
        return speed && left / speed >= 0 ? left / speed : 999;
      };
      const value = (name) => (name === 'time' ? (now - startedAt) / 1000 : values.get(name) ?? plan.values[name] ?? 0);
      const work = (steps) => evaluate(steps, { value, about });
      for (const rule of rules) {
        if (rule.isDone) continue;
        const was = rule.isDown;
        if (rule.at) {
          if (work(rule.at) * 1000 + rule.late <= LOOK_MS * 3) Object.assign(rule, { isDown: false, isDone: true });
        } else if (rule.isDown ? (rule.off ? work(rule.off) : !work(rule.on)) : rule.on && work(rule.on)) rule.isDown = !rule.isDown;
        if (was !== rule.isDown) events.push({ t: now, code: rule.isButton ? -rule.code : rule.code, isDown: rule.isDown });
      }
      hits = plan.until && work(plan.until) ? hits + 1 : 0;
      if (hits >= sure) return 'until';
      return rules.some((r) => r.at) && rules.every((r) => !r.at || r.isDone) ? 'release' : null;
    }
  };
}

/** What the recorded run has read itself, for the values that are still set up in the same way: name -> [{ t, value, seen }] */
function readingsOf(rows, flow, recordedFlow) {
  const setup = (f) => new Map(toSensors(f, (f?.sensors || []).map((s) => s.name)).map((s) => [s.name, JSON.stringify(s)]));
  const [now, then] = [setup(flow), recordedFlow ? setup(recordedFlow) : new Map()];
  const known = new Map([...now].filter(([name, text]) => then.get(name) === text).map(([name]) => [name, []]));
  for (const { t: ms, v, seen } of rows) for (const name of Object.keys(v)) known.get(name)?.push({ t: ms, value: v[name], seen: seen.includes(name) });
  return new Map([...known].filter(([, readings]) => readings.length));
}

/**
 * Resolves to { ok, text, from, to, rounds, values, lines: [{ t, type, text, blockId }], presses, held, joined, isCut }.
 * `measure(pictures, sensors, checks)` reads some pictures: [{ values, checks }].
 * `isOver()` says that there is no more time for it. `onProgress` gets 0 to 1.
 */
export async function tryOnRecording(flow, { pictures, events = [], values: rows = [], recordedFlow: savedThen, size }, { measure, profiles = [], from = pictures[0], to = pictures.at(-1), isOver = () => false, onProgress = () => {} }) {
  const shown = pictures.filter((ms) => ms <= to);
  if (!shown.length) throw new Error(t('There are no pictures in this recording.'));
  const recordedFlow = savedThen && normalizeFlow(savedThen); // an older version of the app may have saved it
  const lines = [];
  const held = [];
  const joined = [];
  const recordedPressing = pressingIn(recordedFlow);
  const then = onlyFrom(recordedPressing, events).map((e) => ({ ...e }));
  const pressing = pressingIn(flow);
  const lives = livesOf(events, recordedFlow);
  const sizes = new Map(); // of copies, which take long to find out
  const window = { process: flow.process, x: 0, y: 0, w: size?.w || 1920, h: size?.h || 1080, isFront: true };
  const blockOf = new Map();
  walk(flow, (b) => { blockOf.set(b.id, b); });
  let clock = from;
  let isCut = false;
  let live = null;
  const nowShown = () => lastBefore(shown, clock, (ms) => ms) ?? shown[0];

  // Each question is answered for some pictures at once, because the next ones are asked about soon
  const answers = new Map();
  const answerOf = async (key, ms, sensors, checks) => {
    const of = answers.get(key) || answers.set(key, new Map()).get(key);
    if (!of.has(ms)) {
      const at = shown.indexOf(ms);
      const part = shown.slice(at, at + AHEAD).filter((p) => !of.has(p));
      const rows = await measure(part, sensors.map((s) => (sizes.has(s.name) ? { ...s, size: sizes.get(s.name) } : s)), checks);
      rows.forEach((row, i) => {
        of.set(part[i], row);
        for (const s of sensors) if (s.kind === 'copy' && !s.size && row.values[s.name]?.seen) sizes.set(s.name, row.values[s.name].size);
      });
      onProgress(Math.min(1, (clock - from) / Math.max(1, to - from)));
    }
    return of.get(ms);
  };
  // Opening a picture takes longer than reading one more color from it, so those are read all at once.
  // Looking for a picture takes long, so that is only done when the flow asks for it.
  const isQuick = (s) => !s.area?.on && COLOR_KINDS.includes(s.kind);
  const quick = toSensors(flow, flow.sensors.filter((s) => !sensorProblem(flow, s)).map((s) => s.name)).filter(isQuick);
  const known = readingsOf(rows, flow, recordedFlow);
  /** At `at`: what the recorded run has read then, and the rest from the picture */
  const read = async (wanted, ms, at = clock) => {
    const values = {};
    const sensors = wanted.filter((s) => {
      const last = known.has(s.name) && lastBefore(known.get(s.name), at);
      if (!last || at - last.t > FRESH_MS) return true;
      values[s.name] = last;
      return false;
    });
    const slow = sensors.filter((s) => !isQuick(s));
    Object.assign(values, {
      ...(slow.length < sensors.length ? (await answerOf('quick', ms, quick, [])).values : {}),
      ...(slow.length ? (await answerOf(slow.map((s) => s.name).join(), ms, slow, [])).values : {}),
      ...values
    });
    return Object.fromEntries(wanted.map((s) => [s.name, values[s.name]]));
  };

  const advance = (ms) => {
    clock += ms;
    if (isOver()) {
      isCut = true;
      runner.stop(t('There was no time for the rest.'));
    } else if (clock > to) runner.stop(t('The recording is over.'));
  };
  const runner = new FlowRunner({
    profiles,
    now: () => clock,
    random: () => 0.5,
    sleep: async (ms) => { advance(ms); await null; },
    eyes: {
      front: async () => window,
      cursor: async () => ({ x: window.w >> 1, y: window.h >> 1 }),
      at: async () => ({ process: flow.process }),
      find: async ({ process, ...query }) => {
        advance(LOOK_MS);
        return (await answerOf(`f ${JSON.stringify(query)}`, nowShown(), [], [query])).checks[0];
      },
      read: async ({ sensors }) => {
        advance(LOOK_MS);
        return read(sensors, nowShown());
      },
      live: async ({ plan }) => {
        // The pictures show what live control did then, so it ends at the latest when it did then
        const sign = liveSign(blockOf.get(runner.state.blockId));
        const then = lives.find((l) => l.sign === sign && l.to > clock && l.from < clock + JOIN_MS);
        live = { ...liveOf(plan, clock), plan, at: -1, why: null, values: null, then };
        return true;
      },
      liveState: async () => {
        // Every look of the recorded run since the last time. Otherwise every picture, of which there are far fewer.
        const { plan, then } = live;
        const isKnown = then && plan.sensors.length > 0 && plan.sensors.every((s) => known.has(s.name));
        const moments = (isKnown ? known.get(plan.sensors[0].name).map((r) => r.t) : shown).filter((ms) => ms > live.at && ms <= clock && (ms >= live.startedAt || (!isKnown && ms === nowShown())));
        const sure = isKnown ? plan.sure : Math.max(1, Math.ceil(plan.sure / 12)); // a real run looks many times between two pictures
        for (const ms of moments) {
          live.at = ms;
          live.values = await read(plan.sensors, lastBefore(shown, ms, (p) => p) ?? shown[0], isKnown ? ms : clock);
          live.why = live.look(live.values, Math.max(ms, live.startedAt), held, sure);
          if (live.why) break;
        }
        const ms = clock - live.startedAt;
        const isOverThen = live.then && clock >= live.then.to;
        const why = live.why || (isOverThen ? (live.then.isInTime ? 'until' : 'time') : ms >= live.plan.maxMs ? 'time' : null);
        return { isOver: !!why, why, ms, isAway: false, fps: 60, values: live.values, error: null };
      },
      liveStop: async () => { live = null; }
    },
    hands: { isDry: true, ...Object.fromEntries(['start', 'key', 'move', 'button', 'wheel', 'release', 'stop'].map((name) => [name, async () => {}])) },
    onLog: (entry) => {
      if (lines.length < MAX_LINES) lines.push({ t: Math.round(clock), ...entry });
      if (entry.type !== 'do' || !pressing.has(entry.blockId)) return;
      const same = then.find((e) => e.t > clock && e.t <= clock + JOIN_MS && !e.isUsed && recordedPressing.get(e.blockId) === pressing.get(entry.blockId));
      if (!same) return;
      same.isUsed = true;
      if (same.t - clock > LOOK_MS) joined.push({ t: Math.round(clock), to: same.t });
      clock = same.t;
    },
    onAlert: () => {}
  });

  const result = await runner.run(flow);
  onProgress(1);
  return {
    ...result, from, to: Math.round(Math.min(clock, to)), rounds: runner.state.round, values: runner.state.values || {}, isCut, joined, held,
    lines, presses: onlyFrom(pressing, lines), recorded: then.filter((e) => e.t >= from && e.t <= to).map(({ isUsed, ...e }) => e)
  };
}

/**
 * How good the moments were at which it pressed. `expect`: when it should have, in ms.
 * { right: [{ expected, at }], missed: [ms], wrong: [ms] }
 */
export function scoreOf(presses, expect, within = 700) {
  const left = presses.map((p) => p.t);
  const right = [];
  const missed = [];
  for (const ms of [...expect].sort((a, b) => a - b)) {
    const near = left.filter((p) => Math.abs(p - ms) <= within).sort((a, b) => Math.abs(a - ms) - Math.abs(b - ms))[0];
    if (near === undefined) missed.push(ms);
    else {
      left.splice(left.indexOf(near), 1);
      right.push({ expected: ms, at: near });
    }
  }
  return { right, missed, wrong: left };
}

/** The key or button that an AI or a user means: "MOUSE_RIGHT" -> the block types and fields to look for */
export function pressesWith(flow, presses, key) {
  const { code } = resolveKey(key);
  return onlyFrom(pressingIn(flow, (b) => keyOf(b) !== null && b.action !== 'UP' && resolveKey(keyOf(b)).code === code), presses);
}
