// What an AI can do in this app, see electron/mcpTools.cjs for how it is told about it.
//  - it only sees the one window that the user chose for it
//  - everything that presses a key goes through askRun(), which asks the user unless they allowed it for an hour
//  - it never deletes anything, and only replaces what it made itself and nobody changed since
import { analyzeFlow, callCounts, countBlocks, createRule, digitsOf, normalizeFlow, normalizeSensor, picturesOf, toQuery, toSensors, walk, withSigns } from './flowModel.js';
import { flowControl } from './flowControl.js';
import { ask } from './liveControl.js';
import { analyzeProfile, normalizeProfile } from './macroModel.js';
import { ignoresBackground, isHiddenMode } from './inputMode.js';
import { mouseButtonOf, resolveKey } from './keyCatalog.js';
import { profileStorage } from './profileStorage.js';
import { eventText, heldName, heldSpans } from './recordings.js';
import { pressesWith, scoreOf, tryOnRecording } from './replay.js';
import { runHistory, sumUp } from './runHistory.js';
import { serialManager } from './serialManager.js';
import { combinations, simulate } from './simulate.js';
import { storage } from './storage.js';
import { t } from './language.js';

const WINDOW_KEY = 'macro_control_ai_window';
const MADE_KEY = 'macro_control_ai_made';
const MUMU = '@mumu';
const MAX_TEXT = 60000;
const MAX_RUN_S = 60;
const MAX_ACT_S = 30;         // of steps that an AI does live
const AI_MODES = ['window', 'pc', 'board']; // what an AI may ask for
const PATIENCE_MS = 45000;   // many programs give up on an answer after 60 seconds
const FIRST_LOOK_S = 10;     // a run that takes longer goes on while the AI looks at it
const CHECK_MS = 100;
const MAX_HOLD_MS = 5000;
const MAX_AWAY_MS = 30000; // that a run waits for its window to come to the front
const TIME_STEP_MS = 100;
const MODE_START_MS = 4000;
const PART = 15; // pictures measured in one go
const TRY_MS = 40000; // for trying a flow on a recording, then it says where to go on
const MAX_SWEEP = 24;

/** The tools of this window, so that others can ask whether a test run of the AI is going on */
export const aiRun = { current: null };

/** The window the AI may see: { process, isMuMu } */
export const aiWindow = {
  get() {
    const saved = storage.getItem(WINDOW_KEY) || '';
    return saved === MUMU ? { process: 'MuMu', isMuMu: true } : { process: saved, isMuMu: false };
  },
  set: (process) => storage.setItem(WINDOW_KEY, process),
  setMuMu: () => storage.setItem(WINDOW_KEY, MUMU)
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const number = (v, low, high, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(low, Math.min(high, Number(v))) : fallback);
const list = (v) => (Array.isArray(v) ? v : []);
const r1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

const say = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { type: 'text', text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… cut off, ask for less at once` : text };
};
const picture = (data) => ({ type: 'image', data: data.replace(/^data:[^,]*,/, ''), mimeType: 'image/jpeg' });
const regionOf = (r) => (r ? { x: number(r.x, 0, 0.999, 0), y: number(r.y, 0, 0.999, 0), w: number(r.w, 0.001, 1, 1), h: number(r.h, 0.001, 1, 1) } : undefined);

/** The same as what the AI saved, as long as nobody changed it */
const markOf = (thing) => {
  let hash = 5381;
  for (const c of JSON.stringify(thing)) hash = ((hash * 33) ^ c.codePointAt(0)) >>> 0;
  return hash;
};
const made = {
  load() { try { return { flows: {}, macros: {}, ...JSON.parse(storage.getItem(MADE_KEY)) }; } catch (e) { return { flows: {}, macros: {} }; } },
  isMine(kind, thing) { return this.load()[kind][thing.id] === markOf(thing); },
  add(kind, thing) {
    const all = this.load();
    all[kind][thing.id] = markOf(thing);
    storage.setItem(MADE_KEY, JSON.stringify(all));
  }
};

const loadImage = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('The picture could not be read.'));
  image.src = src;
});

/** Lines with the fractions of the window, so that positions can be read off */
async function withGrid(data, region = { x: 0, y: 0, w: 1, h: 1 }) {
  const image = await loadImage(`data:image/jpeg;base64,${data}`);
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const g = canvas.getContext('2d');
  g.drawImage(image, 0, 0);
  g.font = 'bold 12px Segoe UI';
  const draw = (from, size, pixels, line, label) => {
    const step = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1].find((s) => size / s <= 11) || 0.1;
    for (let i = Math.ceil(from / step); i * step < from + size; i++) {
      const at = Math.round(((i * step - from) / size) * pixels) + 0.5;
      g.strokeStyle = 'rgb(0 0 0 / 0.5)';
      g.lineWidth = 3;
      line(at);
      g.strokeStyle = 'rgb(255 255 0 / 0.8)';
      g.lineWidth = 1;
      line(at);
      label(String(Number((i * step).toFixed(3))), at);
    }
  };
  const stroke = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.stroke(); };
  const write = (text, x, y) => { g.lineWidth = 3; g.strokeStyle = '#000'; g.strokeText(text, x, y); g.fillStyle = '#ff0'; g.fillText(text, x, y); };
  draw(region.x, region.w, image.width, (x) => stroke(x, 0, x, image.height), (text, x) => write(text, x + 3, 12));
  draw(region.y, region.h, image.height, (y) => stroke(0, y, image.width, y), (text, y) => write(text, 3, y - 3));
  return canvas.toDataURL('image/jpeg', 0.88);
}

/** How many percent of the pixels differ between recorded pictures and the first one */
async function differences(id, [first, ...others]) {
  const pixels = async (ms) => {
    const image = await loadImage(await ask('recPicture', { id, ms }));
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: Math.max(1, Math.round((320 * image.height) / image.width)) });
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    return g.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const a = await pixels(first);
  const out = [];
  for (const ms of others) {
    const b = await pixels(ms);
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48) n += 1;
    out.push(Math.round((100000 * n) / (a.length / 4)) / 1000);
  }
  return out;
}

const spread = (all, count) => (all.length <= count ? all : Array.from({ length: count }, (_, i) => all[Math.round((i * (all.length - 1)) / Math.max(1, count - 1))]));
const within = (items, { from, to }, timeOf = (x) => x) => items.filter((x) => timeOf(x) >= number(from, 0, Infinity, 0) && timeOf(x) <= number(to, 0, Infinity, Infinity));

/** How steady a value is: { seen: percent, min, max, usualJump, biggestJump } */
function describe(readings) {
  const values = readings.filter((v) => v !== null);
  const jumps = readings.slice(1).map((v, i) => (v === null || readings[i] === null ? null : Math.abs(v - readings[i]))).filter((v) => v !== null).sort((a, b) => a - b);
  return {
    seen: readings.length ? Math.round((100 * values.length) / readings.length) : 0,
    min: values.length ? r1(Math.min(...values)) : null,
    max: values.length ? r1(Math.max(...values)) : null,
    usualJump: r1(jumps[jumps.length >> 1]),
    biggestJump: r1(jumps.at(-1))
  };
}

/**
 * `getApp()` answers { store, profiles, onProfilesChange, isBusy, wantedMode } as they are now.
 * `askRun({ kind, name, why, seconds, mode, wanted, process, isMuMu })` resolves to { mode } or to null.
 * `wanted` is the way of pressing that the AI asks for, if it does. The user has the last word.
 */
export function createAiTools({ getApp, askRun }) {
  let isRunning = false; // a run that the AI asked for
  let isAsking = false;  // the user is being asked
  let current = null;    // that run, once it was allowed: { flow, startedAt, left }

  const place = () => {
    const { process, isMuMu } = aiWindow.get();
    if (!process) throw new Error('The user has not chosen a window for you yet. Ask them to do that in the app: Settings, "Help from an AI".');
    return { process, isMuMu, mode: isMuMu ? 'mumu' : 'window' };
  };
  const look = () => { const { process, mode } = place(); return { process, mode }; };
  /**
   * What should press the keys: what the AI asks for, the real input a flow was made for, or what is known
   * to be needed here. '' leaves it to the user: their settings, or what they allowed for an hour.
   */
  const wantedMode = (mode, own = '') => {
    const { process, isMuMu } = place();
    if (isMuMu) return '';
    if (mode && !AI_MODES.includes(mode)) throw new Error(`"mode" is one of: ${AI_MODES.join(', ')}.`);
    return mode || (own === 'pc' || own === 'board' ? own : '') || ((own || serialManager.settingsMode) === 'window' && ignoresBackground(process) ? 'pc' : '');
  };
  /** After a run in the background: many games take no notice of it, and then nothing else says so */
  const adviceFor = (mode) => (mode === 'window' ? 'This was pressed in the background. If the picture does not show the effect, this program ignores that. Do not ask the user for help with it: do the same again with mode "pc", the real mouse and keyboard.' : undefined);

  // --- Flows ---
  const isHere = (flow) => {
    const { process, isMuMu } = place();
    const mode = flow.mode || serialManager.settingsMode;
    return isMuMu ? mode === 'mumu' : mode !== 'mumu' && same(flow.process, process);
  };
  const flowOf = (id) => {
    const flow = getApp().store.latest(String(id));
    if (!flow) throw new Error(`There is no flow with the id ${id}. "list_flows" shows them.`);
    if (!isHere(flow)) throw new Error('That flow is for another window, which you may not see.');
    return flow;
  };
  const problemsOf = (flow) => analyzeFlow(flow, { profiles: getApp().profiles, mode: place().isMuMu ? 'mumu' : flow.mode || serialManager.settingsMode }).map((p) => {
    let type;
    walk(flow, (b) => { if (b.id === p.blockId) type = b.type; });
    return { block: p.blockId || undefined, type, problem: p.text };
  });
  const countAll = (raw) => countRaw(raw?.blocks) + list(raw?.functions).reduce((n, fn) => n + countRaw(fn?.blocks), 0);
  const countRaw = (blocks) => list(blocks).reduce((n, b) => n + 1 + ['then', 'else', 'body', 'cases'].reduce((m, k) => m + countRaw(b?.[k]), 0), 0);

  // The signs of numbers are long and mean nothing to an AI, so they stay here: name of the value -> what was learned
  const learned = new Map();
  /** A value as an AI gives it, with the signs that were taught for its name, or that the flow had before */
  const withLearned = (v, old) => {
    if (v?.kind !== 'number' || list(v.signs).length) return v;
    const signs = learned.get(v.name) || old?.sensors.find((s) => s.kind === 'number' && s.name === v.name)?.signs;
    return signs ? { ...v, signs } : v;
  };
  const forAi = (flow) => ({ ...flow, sensors: flow.sensors.map(({ signs, ...s }) => (signs ? { ...s, knowsTheDigits: digitsOf({ signs }).known } : s)) });

  /** A flow that only exists to read `values` and `checks` with it */
  function probe(values, checks) {
    const sensors = list(values).map((v, i) => normalizeSensor({ ...withLearned(v), name: v?.name || `v${i + 1}` }));
    const flow = normalizeFlow({ process: place().process, sensors, blocks: list(checks).map((c) => ({ ...c, type: 'IF' })) });
    return { flow, sensors: toSensors(flow, flow.sensors.map((s) => s.name)), checks: flow.blocks.map((b) => toQuery(flow, b)) };
  }

  const shown = (answer) => Object.fromEntries(Object.entries(answer).map(([name, v]) => [name, {
    value: r1(v.value), seen: v.seen, ...(v.text ? { text: v.text } : {}), ...(v.hit ? { at: v.hit } : {}), ...(v.size ? { size: v.size } : {})
  }]));

  // --- Recordings ---
  async function recordingOf(id) {
    const data = await ask('recGet', String(id));
    const { process, mode } = data.meta;
    const { isMuMu, process: mine } = place();
    if (isMuMu ? mode !== 'mumu' : !same(process, mine)) throw new Error('That recording is of another window, which you may not see.');
    return data;
  }
  const pictureAt = async (args) => {
    if (!args.recording) return {};
    const { pictures } = await recordingOf(args.recording);
    if (!pictures.length) throw new Error('That recording has no pictures.');
    const ms = number(args.ms, 0, Infinity, 0);
    return { recording: String(args.recording), ms: pictures.reduce((a, b) => (Math.abs(b - ms) < Math.abs(a - ms) ? b : a)) };
  };

  /** [{ ms, values, checks }] of pictures of a recording */
  async function measure(id, pictures, sensors, checks) {
    const rows = [];
    for (let i = 0; i < pictures.length; i += PART) {
      const part = pictures.slice(i, i + PART);
      const answers = await ask('recMeasure', { id, pictures: part, sensors, checks });
      answers.forEach((a, j) => rows.push({ ms: part[j], ...a }));
    }
    return rows;
  }

  function mustWork(flow, start) {
    const problems = problemsOf(flow);
    if (problems.length) throw new Error(`${start}: ${problems.map((p) => [p.type && `${p.type} ${p.block}:`, p.problem].filter(Boolean).join(' ')).join(' ')}`);
  }

  // --- Runs ---
  let waiting = null; // the outcome of a run that the AI was not told yet
  /** What the run that goes on is doing right now, for an AI that looks at it meanwhile */
  const progress = () => {
    const { state, lines } = flowControl;
    if (!current || !state.isActive) return undefined;
    let at;
    walk(current.flow, (b) => { if (b.id === state.blockId) at = `${b.type} ${b.id}`; });
    return {
      flow: state.name, secondsSoFar: r1((Date.now() - current.startedAt) / 1000), secondsLeft: r1(Math.max(0, current.left) / 1000), at,
      isWaiting: state.mode === 'away' ? 'The window is not in front, so nothing is pressed until it is.' : state.mode === 'pause' ? 'The user paused it.' : undefined,
      calculated: Object.keys(state.values || {}).length ? state.values : undefined, log: lines.slice(-10).map((l) => l.text)
    };
  };
  /**
   * What a run came to. When it is not over after `wait` seconds: how it looks now, while it goes on.
   * Then "run_result" asks again. The time in which the user is asked does not count.
   */
  async function outcome({ wait = PATIENCE_MS / 1000, region, width } = {}) {
    const mine = waiting;
    const since = Date.now();
    const isLate = () => Date.now() - since >= PATIENCE_MS || (!!current && Date.now() - Math.max(since, current.startedAt) >= wait * 1000);
    let done;
    while (!done && !isLate()) done = await Promise.race([mine, sleep(CHECK_MS)]);
    if (!done) {
      if (isAsking) return [say({ status: 'The user has not answered yet.', next: 'Call "run_result" now. It waits for the answer.' })];
      const now = await ask('watch', { ...look(), sensors: [], region, width }).catch((err) => ({ error: err.message }));
      return [
        say({ status: 'It is still running.', ...progress(), picture: now.image ? region || 'all of the window, right now' : now.error, next: 'Look at it. Does it go wrong, or is it stuck? Then "stop". Otherwise "run_result" for the next picture, until you get the result.' }),
        ...(now.image ? [picture(now.image)] : [])
      ];
    }
    if (waiting === mine) waiting = null;
    if (done.error) throw done.error;
    return done.content;
  }
  const answerInTime = (work, view) => {
    waiting = work.then((content) => ({ content }), (error) => ({ error }));
    return outcome(view);
  };
  const viewOf = ({ wait, region, width }, fallback) => ({ wait: number(wait, 1, PATIENCE_MS / 1000, fallback), region: regionOf(region), width: Math.round(number(width, 200, 1600, 1000)) });

  let awayMs = 0; // how long the last run waited for its window
  /** Ends the run after this time. Waiting for the window does not count, but is not endless either. */
  function limitTime(seconds) {
    let left = seconds * 1000;
    let away = MAX_AWAY_MS;
    let last = Date.now();
    awayMs = 0;
    return setInterval(() => {
      const passed = Date.now() - last;
      last += passed;
      if (flowControl.state.mode === 'run') left -= passed;
      else {
        away -= passed;
        awayMs += passed;
      }
      if (current) current.left = left;
      if (left <= 0) flowControl.stop(t('The time for this test is over.'));
      else if (away <= 0) flowControl.stop(t('The window did not come to the front.'));
    }, TIME_STEP_MS);
  }

  async function startRun(flow, { mode, isDry, seconds }) {
    const app = getApp();
    isRunning = true;
    let timer;
    try {
      app.store.flush();
      if (!isDry) {
        await serialManager.useMode(mode);
        if (!(await serialManager.whenReady(MODE_START_MS))) throw new Error(mode === 'board' ? 'The ESP32 board is not connected.' : 'What presses the keys did not start.');
      }
      if (getApp().isBusy()) throw new Error('Something else is running now.');
      // The user has just answered in this app, so the game is behind it
      if (!isDry && !isHiddenMode(mode)) await ask('toFront', { process: flow.process }).catch(() => {});
      current = { flow, startedAt: Date.now(), left: seconds * 1000 };
      timer = limitTime(seconds);
      const result = await flowControl.start(flow, { profiles: app.profiles, isDry, mode, keeps: 'all', by: 'ai', isListed: !!app.store.latest(flow.id) });
      return { ...result, waitedS: awayMs >= 1000 ? r1(awayMs / 1000) : undefined, lines: flowControl.lines.map((l) => l.text), own: flowControl.state.values || {} };
    } finally {
      clearInterval(timer);
      current = null;
      if (!isDry) await serialManager.useMode(getApp().wantedMode);
      isRunning = false;
    }
  }
  const mustBeFree = () => {
    if (isRunning) throw new Error('Your last run is still going on, so this was not done. "run_result" shows it, "stop" ends it.');
    if (isAsking || getApp().isBusy()) throw new Error('Something is running already. Wait until it has ended.');
  };
  async function allowed(question) {
    mustBeFree();
    isAsking = true;
    try {
      const { process, isMuMu } = place();
      const answer = await askRun({ process, isMuMu, ...question });
      if (!answer) throw new Error('The user did not allow this run, or did not answer. Ask them in your chat before you try again.');
      return answer.mode;
    } finally {
      isAsking = false;
    }
  }

  async function runAndTell(flow, { time, dry, why, wanted }) {
    const mode = dry ? place().mode : await allowed({ kind: 'flow', name: flow.name, why: String(why || '').slice(0, 300), seconds: time, mode: wanted || flow.mode || serialManager.settingsMode, wanted });
    const { ok, text, recordingId, lines, own, waitedS } = await startRun(flow, { mode, isDry: !!dry, seconds: time });
    const last = { ...own };
    if (recordingId) for (const row of (await ask('recGet', recordingId)).values) Object.assign(last, row.v);
    return [say({ ok, ended: text, mode: dry ? 'nothing was pressed' : mode, advice: dry ? undefined : adviceFor(mode), secondsWaitedForTheWindow: waitedS, recording: recordingId, lastValues: last, log: lines.length > 60 ? [...lines.slice(0, 15), '…', ...lines.slice(-44)] : lines })];
  }

  /** Live: does these steps now and shows at once how it looks afterwards */
  async function actAndTell(flow, { time, why, wanted, region, width }) {
    const names = flow.blocks.map((b) => (b.type === 'KEY' ? `KEY ${resolveKey(b.key).label || b.key}` : b.type)).join(', ').slice(0, 120);
    const mode = await allowed({ kind: 'act', name: names, why: String(why || '').slice(0, 300), seconds: time, mode: wanted || serialManager.settingsMode, wanted });
    const { ok, text, recordingId, lines, waitedS } = await startRun(flow, { mode, isDry: false, seconds: time });
    const now = await ask('watch', { ...look(), sensors: [], region, width });
    return [say({ ok, ended: text, mode, advice: adviceFor(mode), secondsWaitedForTheWindow: waitedS, recording: recordingId, log: lines.slice(-30), pictureAfter: region || 'all of the window' }), picture(now.image)];
  }

  async function pressAndTell(flow, { press, label, why, wanted }) {
    const mode = await allowed({ kind: 'input', name: label, why: String(why || '').slice(0, 300), seconds: 5, mode: wanted || serialManager.settingsMode, wanted });
    const { ok, text, recordingId } = await startRun(flow, { mode, isDry: false, seconds: 30 });
    if (!ok || !recordingId) throw new Error(text);

    const { pictures, events } = await ask('recGet', recordingId);
    const pressed = events.find((e) => e.blockId === flow.blocks.find((b) => b.type === press[0].type).id)?.t ?? 0;
    if (!pictures.length) throw new Error('There are no pictures to compare.');
    // A picture is only kept when something changed, so there may be none after the input
    const before = pictures.filter((p, i) => i === 0 || p < pressed - 20);
    const after = pictures.slice(before.length);
    const reference = before.at(-1);
    const byItself = Math.max(0, ...(await differences(recordingId, [reference, ...before.slice(0, -1)])));
    const withInput = Math.max(0, ...(await differences(recordingId, [reference, ...after])));
    const isSure = withInput > byItself * 1.5 + 0.05;
    const verdict = isSure ? 'It reacted.' : byItself > 2 ? 'Unclear: a lot moves by itself. Compare the pictures, or test something with a clear effect, such as opening a menu.' : 'Nothing happened. This mode may not work with this window.';
    const sheet = await ask('recSheet', { id: recordingId, pictures: [before[0], reference, after[0], after.at(-1)].filter((p, i, all) => p !== undefined && all.indexOf(p) === i), columns: 2, width: 560 });
    return [say({ verdict, mode, advice: isSure ? undefined : adviceFor(mode), changedByItself: `${byItself}%`, changedAfterInput: `${withInput}%`, pressedAt: pressed, recording: recordingId }), picture(sheet.image)];
  }

  const tools = {
    async status() {
      const { process, isMuMu } = aiWindow.get();
      const front = process ? await ask('front', look()).catch((err) => ({ error: err.message })) : null;
      const { settingsMode, mode, isReady } = serialManager.getConnection();
      return [say({
        window: process ? (isMuMu ? 'the MuMu Android player' : process) : null,
        windowState: !process ? 'The user has to choose one in Settings' : front.error || { width: front.w, height: front.h, isInFront: front.isFront },
        pressesTheKeys: { inSettings: settingsMode, inUse: mode, isReady },
        advice: process && !isMuMu && ignoresBackground(process) ? 'This program ignores what is pressed in the background. Ask for mode "pc".' : undefined,
        running: flowControl.state.isActive ? { flow: flowControl.state.name, startedByYou: isRunning } : getApp().isBusy() ? 'a macro of the user' : null
      })];
    },

    async look({ region: wanted, width, grid, values, checks }) {
      const region = regionOf(wanted);
      const { sensors, checks: queries } = probe(values, checks);
      // A live picture finds out its size during the first looks
      for (let i = 0; i < 10 && sensors.some((s) => s.kind === 'copy' && !s.size); i++) await ask('read', { ...look(), sensors });
      const answer = await ask('watch', { ...look(), sensors, region, width: Math.round(number(width, 200, 1600, 1000)) });
      const found = [];
      for (const q of queries) found.push(await ask('find', { ...q, ...look() }));
      return [
        say({ window: { width: answer.w, height: answer.h }, shown: region || 'all of it', running: progress(), values: sensors.length ? shown(answer.values) : undefined, checks: queries.length ? found : undefined }),
        picture(grid ? await withGrid(answer.image, region) : answer.image)
      ];
    },

    async health() {
      const h = await ask('health', { ...look(), ms: 2000 });
      const notes = [];
      if (h.isBlack) notes.push('The pictures are black. Fullscreen games often are: ask the user to switch to borderless window.');
      else if (!h.changes) notes.push('Nothing changed for 2 seconds. Either nothing moves right now, or this window gives out an old picture while it is covered. Look twice while something moves.');
      return [say({ picturesPerSecond: h.fps, differentPictures: h.changes, isBlack: h.isBlack, width: h.w, height: h.h, isInFront: h.isInFront, notes })];
    },

    async colors({ points, region, ...rest }) {
      const from = await pictureAt(rest);
      return [say(await ask('colors', { ...look(), ...from, region: regionOf(region), points: list(points).slice(0, 40) }))];
    },

    async teach_number({ value, says, ...rest }) {
      const text = String(says ?? '').replace(/\s/g, '');
      if (!value?.name || !text) throw new Error('"value" with a name, and "says" are needed.');
      const sensor = normalizeSensor({ ...withLearned(value), kind: 'number' });
      if (!sensor.area || !sensor.colors.length) throw new Error('The value needs an "area" and "colors".');
      const { id: _, ...query } = sensor;
      const { learned: { count, signs, wrong, alike }, image } = await ask('learn', { ...look(), ...(await pictureAt(rest)), sensor: query, says: text, withImage: true });
      if (count !== [...text].length) throw new Error(`There are ${count} signs of that color in the area, and "${text}" has ${[...text].length}. Look at the area enlarged: is anything else of that color in it, is the color right, or do signs touch each other? Then change the area, the colors or the tolerance.`);
      if (alike) return [say({ learned: 'nothing', why: `Two signs look the same in this picture, but you wrote ${alike[0]} and ${alike[1]}. Read the picture again: the number may have changed since you looked.` }), picture(image)];
      const next = withSigns(sensor, signs, wrong);
      learned.set(sensor.name, next.signs);
      const { known, missing } = digitsOf(next);
      return [say({ learned: signs.length ? signs.map((s) => s.text).join('') : 'nothing new', corrected: wrong.length ? wrong.map((w) => `This sign was taught as ${w.was} before, now it is ${w.text}. One of the two was wrong. If it was this one, teach it again.`) : undefined, knows: known, notSeenYet: missing, note: 'The picture is what it learned from. Does it really say that? The number may have changed since you looked: then teach it again, best from a recorded picture. It is kept under the name of the value: give the same name in "values" and in save_flow, without "signs". Now measure_recording or look: a text with "?" has a sign that it does not know in this light, so teach that picture too.' }), picture(image)];
    },

    async make_picture({ region, ...rest }) {
      if (!region) throw new Error('"region" is missing.');
      return [say(await ask('makePicture', { ...look(), ...(await pictureAt(rest)), region: regionOf(region) }))];
    },

    async list_flows() {
      const { store, profiles } = getApp();
      return [say({
        flows: store.flows.filter(isHere).map((f) => ({ id: f.id, name: f.name, mode: f.mode || 'as in Settings', blocks: countBlocks(f), values: f.sensors.map((s) => s.name), madeByYou: made.isMine('flows', f) })),
        macros: profiles.map((p) => ({ id: p.id, name: p.name, steps: p.steps.length, madeByYou: made.isMine('macros', p) }))
      })];
    },
    get_flow: async ({ id }) => { const flow = flowOf(id); return [say({ flow: forAi(flow), problems: problemsOf(flow) })]; },

    async save_flow({ flow: raw }) {
      if (!raw || typeof raw !== 'object') throw new Error('"flow" is missing.');
      const { store } = getApp();
      const { process, isMuMu } = place();
      const old = raw.id ? store.latest(String(raw.id)) : null;
      if (old && flowControl.state.isActive && flowControl.state.flowId === old.id) throw new Error('That flow is running right now.');
      const isMine = !!old && made.isMine('flows', old);
      const clean = normalizeFlow({ ...raw, sensors: list(raw.sensors).map((v) => withLearned(v, old)), process, mode: isMuMu ? 'mumu' : raw.mode === 'mumu' ? '' : raw.mode });
      const notes = [];
      const lost = countAll(raw) - countBlocks(clean);
      if (lost > 0) notes.push(`${lost} blocks were left out, because their type is unknown, they are in a place where they cannot be, or there are too many.`);
      for (const id of new Set(picturesOf(clean))) if (!(await window.electronAPI.flow.picture(id)).ok) notes.push(`There is no picture with the id ${id}. Make it with make_picture.`);
      const saved = store.put(clean, isMine ? old.id : null);
      made.add('flows', saved);
      if (old && !isMine) notes.push('This is a copy. The one of the user stayed as it was.');
      const ids = [];
      walk(saved, (b) => ids.push(`${b.type} ${b.id}`));
      const unused = saved.functions.filter((fn) => !callCounts(saved).has(fn.id));
      if (unused.length) notes.push(`Nothing calls the function ${unused.map((fn) => `"${fn.name}"`).join(', ')}. Use {"type":"CALL","functionId":"its name"}.`);
      return [say({ id: saved.id, name: saved.name, problems: problemsOf(saved), notes, blocks: ids })];
    },

    async get_macro({ id }) {
      const macro = getApp().profiles.find((p) => p.id === id);
      if (!macro) throw new Error(`There is no macro with the id ${id}.`);
      return [say({ macro })];
    },
    async save_macro({ macro: raw }) {
      if (!raw || typeof raw !== 'object') throw new Error('"macro" is missing.');
      mustBeFree();
      const app = getApp();
      const old = app.profiles.find((p) => p.id === raw.id);
      const isMine = !!old && made.isMine('macros', old);
      const clean = normalizeProfile(raw);
      const id = isMine ? old.id : profileStorage.createProfile(clean.name).id;
      const name = isMine ? clean.name : profileStorage.getProfiles().find((p) => p.id === id).name;
      const saved = profileStorage.updateProfile({ ...clean, id, name });
      made.add('macros', profileStorage.getProfiles().find((p) => p.id === id));
      app.onProfilesChange();
      return [say({ id, name: saved.name, steps: saved.steps.length, problems: analyzeProfile(saved).errors, notes: old && !isMine ? ['This is a copy. The one of the user stayed as it was.'] : [] })];
    },

    async focus() {
      const { process, isMuMu } = place();
      if (isMuMu) return [say('Not needed: the MuMu player works while it is covered.')];
      mustBeFree();
      const { isFront } = await ask('toFront', { process });
      return [say({ isInFront: isFront, next: isFront ? undefined : 'Windows did not allow it. Ask the user to click on the window once.' })];
    },

    async run_flow({ id, seconds, dry, why, mode, ...view }) {
      const flow = flowOf(id);
      const wanted = wantedMode(mode, flow.mode);
      mustWork(flow, 'The flow cannot run yet');
      mustBeFree();
      const time = Math.round(number(seconds, 5, MAX_RUN_S, 30));
      return answerInTime(runAndTell(flow, { time, dry, why, wanted }), viewOf(view, FIRST_LOOK_S));
    },

    async act({ steps, values, seconds, why, mode, region, width }) {
      const { process, isMuMu } = place();
      const wanted = wantedMode(mode);
      const flow = normalizeFlow({ name: t('Steps of the AI'), process, mode: isMuMu ? 'mumu' : '', loopMode: 'once', sensors: list(values), blocks: list(steps) });
      const count = countBlocks(flow);
      if (!count || countRaw(list(steps)) > count) throw new Error('"steps" is a list of blocks as in a flow. None are given, or some have an unknown type or are in a place where they cannot be. Nothing was pressed.');
      mustWork(flow, 'Nothing was pressed');
      mustBeFree();
      return answerInTime(actAndTell(flow, { time: Math.round(number(seconds, 2, MAX_ACT_S, 10)), why, wanted, region: regionOf(region), width: Math.round(number(width, 200, 1600, 1000)) }));
    },

    async run_result(view) {
      if (!waiting) throw new Error('No run of yours is waiting for an answer. "list_recordings" shows what has been recorded.');
      return outcome(viewOf(view || {}, FIRST_LOOK_S));
    },

    async test_input({ key, hold, point, why, mode }) {
      const wanted = wantedMode(mode);
      const { code, label } = resolveKey(key);
      if (!code) throw new Error(`"${key}" is not a key. Examples: "E", "SPACE", "MOUSE_RIGHT".`);
      const ms = Math.round(number(hold, 30, MAX_HOLD_MS, 100));
      const button = { 1: 'left', 2: 'right', 4: 'middle' }[mouseButtonOf(code)];
      if (place().isMuMu && button && button !== 'left') throw new Error('Android only knows taps. Use MOUSE_LEFT.');
      const spot = point ? { kind: 'point', point: { x: number(point.x, 0, 1, 0.5), y: number(point.y, 0, 1, 0.5) } } : { kind: 'here' };
      const press = button
        ? [{ type: 'CLICK', action: 'DOWN', button, place: spot }, { type: 'WAIT', ms }, { type: 'CLICK', action: 'UP', button, place: { kind: 'here' } }]
        : [{ type: 'KEY', action: 'TAP', key, duration: ms }];
      const flow = normalizeFlow({
        name: t('Test of {0}', label),
        process: place().process,
        blocks: [...(button && point ? [{ type: 'MOVE', place: spot }] : []), { type: 'WAIT', ms: 1700 }, ...press, { type: 'WAIT', ms: 1700 }]
      });
      return answerInTime(pressAndTell(flow, { press, label, why, wanted }));
    },

    async stop() {
      if (!isRunning || !flowControl.state.isActive) return [say('No test of yours is running.')];
      flowControl.stop(t('The AI stopped it.'));
      await flowControl.stopAndWait();
      return waiting ? outcome() : [say('Stopped.')];
    },

    async run_history({ id }) {
      const flows = id ? [flowOf(id)] : getApp().store.flows.filter(isHere);
      return [say(flows.map((f) => {
        const runs = runHistory.of(f.id);
        return { id: f.id, flow: f.name, together: runs.length ? { runs: runs.length, minutes: r1(sumUp(runs).ms / 60000), counted: sumUp(runs).counts } : 'never ran', runs: runs.slice(0, 15).map((r) => ({ at: new Date(r.startedAt).toLocaleString('sv'), by: r.by, minutes: r1((r.endedAt - r.startedAt) / 60000), rounds: r.rounds, counted: r.counts, ok: r.isOk, ended: r.text, savedPictures: r.clips || undefined, recording: r.recordingId || undefined })) };
      }))];
    },

    async list_recordings() {
      const { process, isMuMu } = place();
      const all = (await ask('recList')).filter((r) => (isMuMu ? r.mode === 'mumu' : same(r.process, process)));
      return [say(all.map((r) => ({ id: r.id, kind: r.kind === 'clip' ? 'only the last 30 seconds of a run, saved because: ' + r.result : undefined, flow: r.name, flowId: r.flowId, mode: r.mode, by: r.by, seconds: r.endedAt ? r1((r.endedAt - r.startedAt) / 1000) : undefined, pictures: r.pictures, ended: r.result, isRunning: r.isRunning || undefined })))];
    },

    async view_recording({ id, from, to, count, region, width }) {
      const { pictures } = await recordingOf(id);
      const chosen = spread(within(pictures, { from, to }), Math.round(number(count, 1, 24, 12)));
      if (!chosen.length) throw new Error(`There are no pictures in that time. They go from ${pictures[0]} to ${pictures.at(-1)} ms.`);
      const columns = chosen.length === 1 ? 1 : chosen.length <= 4 ? 2 : chosen.length <= 9 ? 3 : 4;
      const sheet = await ask('recSheet', { id, pictures: chosen, columns, region: regionOf(region), width: Math.round(number(width, 80, Math.floor(1600 / columns), chosen.length === 1 ? 1000 : 320)) });
      return [say({ pictures: chosen, all: pictures.length, from: pictures[0], to: pictures.at(-1) }), picture(sheet.image)];
    },

    async recording_data({ id, names, from, to, points }) {
      const { meta, values, events, pictures } = await recordingOf(id);
      const rows = within(values, { from, to }, (r) => r.t);
      const all = [...new Set(rows.flatMap((r) => Object.keys(r.v)))].filter((n) => !list(names).length || names.includes(n));
      const summary = Object.fromEntries(all.map((n) => [n, describe(rows.filter((r) => n in r.v).map((r) => (r.seen.includes(n) ? r.v[n] : null)))]));
      const table = spread(rows, Math.round(number(points, 2, 600, 120)))
        .map((r) => [r.t, ...all.map((n) => (n in r.v && r.seen.includes(n) ? r1(r.v[n]) : '-')), (r.held || []).map(heldName).join('+') || '-'].join(','));
      const held = Object.fromEntries([...heldSpans(rows)].map(([code, spans]) => [heldName(code), { times: spans.length, totalSeconds: r1(spans.reduce((s, [a, b]) => s + b - a, 0) / 1000), firstSpans: spans.slice(0, 20) }]));
      return [say({
        flow: meta.name, mode: meta.mode, by: meta.by, ended: meta.result, seconds: r1((meta.endedAt - meta.startedAt) / 1000), pictures: pictures.length, looks: rows.length, summary, held,
        events: within(events, { from, to }, (e) => e.t).slice(0, 200).map((e) => `${e.t} ${eventText(e)}`)
      }), ...(rows.length ? [say(`ms,${all.join(',')},held\n${table.join('\n')}`)] : [])];
    },

    async measure_recording({ id, values, checks, from, to, count }) {
      const { pictures } = await recordingOf(id);
      const { sensors, checks: queries } = probe(values, checks);
      if (!sensors.length && !queries.length) throw new Error('Say what to read: "values", "checks" or both.');
      const rows = await measure(id, spread(within(pictures, { from, to }), Math.round(number(count, 1, 120, 40))), sensors, queries);
      const names = sensors.map((s) => s.name);
      const read = (r, n) => (r.values[n]?.seen ? r1(r.values[n].value) : null);
      const unread = (r, n) => r.values[n]?.text || '-'; // of a number: what could be read of it, such as 29?
      return [
        say({ pictures: rows.length, values: Object.fromEntries(names.map((n) => [n, describe(rows.map((r) => read(r, n)))])), checks: queries.map((q, i) => ({ check: i + 1, trueIn: rows.filter((r) => r.checks[i].met).length })) }),
        say([`ms,${[...names, ...queries.map((q, i) => `check${i + 1}`)].join(',')}`, ...rows.map((r) => [r.ms, ...names.map((n) => read(r, n) ?? unread(r, n)), ...queries.map((q, i) => (r.checks[i].met ? 1 : 0))].join(','))].join('\n'))
      ];
    },

    async sweep({ id, value, vary, from, to }) {
      const { pictures } = await recordingOf(id);
      if (!value || !vary || typeof vary !== 'object') throw new Error('"value" and "vary" are needed.');
      const fields = Object.fromEntries(Object.entries(vary).filter(([, v]) => Array.isArray(v) && v.length));
      const tries = combinations(fields);
      if (tries.length > MAX_SWEEP) throw new Error(`That are ${tries.length} combinations. ${MAX_SWEEP} are possible at once.`);
      const chosen = spread(within(pictures, { from, to }), 45);
      const { sensors } = probe(tries.map((one, i) => ({ ...value, ...one, name: `try${i + 1}` })));
      const answers = new Map();
      // As many at once as a flow can have
      for (let i = 0; i < sensors.length; i += 8) {
        const part = sensors.slice(i, i + 8);
        const rows = await measure(id, chosen, part, []);
        for (const s of part) answers.set(s.name, describe(rows.map((r) => (r.values[s.name]?.seen ? r.values[s.name].value : null))));
      }
      const results = tries.map((one, i) => ({ ...one, ...answers.get(`try${i + 1}`) })).sort((a, b) => b.seen - a.seen || (a.biggestJump ?? 999) - (b.biggestJump ?? 999));
      return [say({ pictures: chosen.length, note: 'Sorted by how often it was seen, then by how little it jumps. A value that is always seen can still be wrong: check the best ones with view_recording.', results })];
    },

    /** A whole flow on recorded pictures, without a game and without pressing anything */
    async try_flow({ recording, id, flow: raw, from, to, expect, within: near, key }) {
      if (!raw && !id) throw new Error('Say which flow: "id" of a saved one, or "flow" with all of it. It does not have to be saved.');
      const { meta, pictures, events, values } = await recordingOf(recording);
      if (!pictures.length) throw new Error('That recording has no pictures.');
      const { process, isMuMu } = place();
      const flow = raw ? normalizeFlow({ ...raw, sensors: list(raw.sensors).map((v) => withLearned(v)), process, mode: isMuMu ? 'mumu' : '' }) : flowOf(id);
      mustWork(flow, 'The flow cannot be tried yet');
      const first = (await ask('recMeasure', { id: String(recording), pictures: [pictures[0]], sensors: [] }))[0];
      const until = Date.now() + TRY_MS;
      const r = await tryOnRecording(flow, { pictures, events, values, recordedFlow: meta.flow, size: first }, {
        measure: (part, sensors, checks) => ask('recMeasure', { id: String(recording), pictures: part, sensors, checks }),
        profiles: getApp().profiles, from: number(from, 0, Infinity, pictures[0]), to: number(to, 0, Infinity, pictures.at(-1)), isOver: () => Date.now() > until
      });
      const counted = key ? pressesWith(flow, r.presses, key) : r.presses;
      const moments = list(expect).map(Number).filter((ms) => Number.isFinite(ms) && ms >= r.from && ms <= r.to);
      const score = expect ? scoreOf(counted, moments, number(near, 50, 10000, 700)) : undefined;
      const gaps = pictures.slice(1).map((ms, i) => ms - pictures[i]).sort((a, b) => a - b);
      const lines = r.lines.map((l) => `${l.t} ${l.text}`);
      return [say({
        tried: `${r.from} to ${r.to} ms`, ended: r.text, goOnWith: r.isCut ? { from: r.to } : undefined, rounds: r.rounds,
        score: score && { right: score.right, missed: score.missed, wrong: score.wrong },
        wouldPress: r.presses.slice(0, 80).map((p) => `${p.t} ${p.text}`), recordedRunPressed: r.recorded.slice(0, 80).map((p) => `${p.t} ${p.text}`),
        lastValues: r.values, log: lines.length > 90 ? [...lines.slice(0, 60), '…', ...lines.slice(-30)] : lines,
        note: `Nothing was pressed. The pictures are ${gaps[gaps.length >> 1] ?? 0} ms apart, so what was there for a shorter time can be missing. They show what the recorded run did: after this flow does something else than that run, what follows means little. What live control holds cannot be tried here, use "simulate" for that.`
      })];
    },

    async simulate({ id, rule: raw, vary, within: near }) {
      const { meta, values } = await recordingOf(id);
      const rule = createRule({ ...raw, kind: 'follow' });
      const { code } = resolveKey(rule.key);
      if (!code) throw new Error(`"${rule.key}" is not a key.`);
      const allowedFields = ['lead', 'targetLead', 'shift', 'dead'];
      const fields = vary && Object.fromEntries(Object.entries(vary).filter(([k, v]) => allowedFields.includes(k) && Array.isArray(v) && v.length).map(([k, v]) => [k, v.map(Number)]));
      let restedAt = performance.now();
      const answer = await simulate(normalizeFlow(meta.flow), rule, values, mouseButtonOf(code) ? -mouseButtonOf(code) : code, {
        ...(fields && Object.keys(fields).length ? { vary: fields } : {}),
        within: number(near, 0.5, 50, 8),
        // The app has to keep the board awake meanwhile
        breathe: async () => {
          if (performance.now() - restedAt < 25) return;
          await sleep(0);
          restedAt = performance.now();
        }
      });
      if (answer.error) throw new Error(answer.error);
      return [say({ note: 'onTarget is the share of time in percent. This is a model: predictionOff says how far it is off after 0.3 s. Try the best one for real.', ...answer })];
    }
  };

  return {
    /** Is a run going on that was asked for here? */
    get isRunning() { return isRunning; },
    async call(name, args) {
      try {
        return { content: await tools[name](args) };
      } catch (err) {
        if (!(err instanceof Error) || err instanceof TypeError) console.error(`[AI] ${name}:`, err);
        return { content: [say(err.message)], isError: true };
      }
    }
  };
}
