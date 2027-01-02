// Values read from drawn games by the real ScreenFinder.exe, live control and recordings with them.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { GAME, PANEL, drawGame } from './helpers/screens.mjs';
import { livePlan, normalizeFlow } from '../src/services/flowModel.js';

const { createRecordings } = createRequire(import.meta.url)('../electron/recordings.cjs');
const EXE = path.join(import.meta.dirname, '../electron/bin/ScreenFinder.exe');
const skip = process.platform !== 'win32' && 'needs Windows';
const [W, H] = [840, 400];
const AT = { x: 520, y: 40 };
let dir, child, nextId = 1, files = 0;
let events = [];
const waiting = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (canvas) => {
  const file = path.join(dir, `game${files++}.png`);
  fs.writeFileSync(file, canvas.png());
  return file;
};
const ask = (cmd, fields = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  waiting.set(id, { resolve, reject });
  child.stdin.write(`${JSON.stringify({ id, cmd, ...fields })}\n`);
});
const show = (options) => ask('test-frame', { file: save(drawGame(options)) });

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eyes-'));
  child = spawn(EXE, ['--test-frame', save(drawGame()), '--process', 'Game'], { windowsHide: true });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const { id, ok, result, error, detail, ...event } = JSON.parse(line);
    if (event.ev) { events.push({ at: performance.now(), ...event, detail }); return; }
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (ok) resolve(result);
    else reject(Object.assign(new Error(detail || error), { code: error }));
  });
});
after(() => {
  child?.kill();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

// The same part of the panel, as a share of the window or next to the title of the panel
const fixed = (r) => ({ x: (AT.x + r.x) / W, y: (AT.y + r.y) / H, w: r.w / W, h: r.h / H });
let title = null;
const tied = (r) => {
  title ??= save(drawGame().crop({ x: AT.x + PANEL.title.x, y: AT.y + PANEL.title.y, w: PANEL.title.w, h: PANEL.title.h }));
  return { x: r.x - PANEL.title.x, y: r.y - PANEL.title.y, w: r.w, h: r.h, on: { file: title, dpi: 96, w: PANEL.title.w, h: PANEL.title.h, winW: W, winH: H } };
};
const sensorsAt = (place) => [
  { name: 'bar', kind: 'bar', dir: 'right', area: place(PANEL.bar), colors: [GAME.yellow], tolerance: 40 },
  { name: 'box', kind: 'spot', dir: 'up', area: place(PANEL.column), colors: [GAME.green], tolerance: 40 },
  { name: 'mark', kind: 'spot', dir: 'up', area: place(PANEL.column), colors: [GAME.red], tolerance: 40 },
  { name: 'share', kind: 'share', dir: 'up', area: place(PANEL.bar), colors: [GAME.yellow], tolerance: 40 }
];
const near = (values, want, by, about) => {
  for (const [name, v] of Object.entries(want)) assert.ok(values[name]?.seen && Math.abs(values[name].value - v) <= by, `${about} ${name}: ${JSON.stringify(values[name])} instead of ${v}`);
};
const read = (sensors) => ask('read', { process: 'game', sensors });

test('bars, colors and positions are read as 0 to 100', { skip }, async () => {
  for (const [bar, box, mark] of [[50, 30, 70], [3, 50, 20], [100, 80, 45], [77, 20, 90]]) {
    await show({ bar, box, mark });
    near(await read(sensorsAt(fixed)), { bar, mark, share: bar }, 1.2, `${bar}/${box}/${mark}`);
    near(await read(sensorsAt(fixed)), { box }, 4, 'the mark can hide a part of the box,'); // its middle moves then
  }
  await show({ bar: 0 });
  const { bar } = await read(sensorsAt(fixed));
  assert.deepEqual([bar.value, bar.seen], [0, false]);
  await show({ hidden: true });
  const gone = await read(sensorsAt(fixed));
  assert.equal(gone.mark.seen, false);
});

test('the other directions count from the other end', { skip }, async () => {
  await show({ bar: 30, mark: 70 });
  const [bar, , mark] = sensorsAt(fixed);
  const v = await read([{ ...mark, name: 'down', dir: 'down' }, { ...bar, name: 'left', kind: 'spot', dir: 'left' }, { ...bar, name: 'right', kind: 'spot', dir: 'right' }]);
  near(v, { down: 30, right: 15, left: 85 }, 1, 'other way');
});

test('parts that are tied to a panel move and grow with it', { skip }, async () => {
  const places = [[AT, 1], [{ x: 60, y: 120 }, 1], [{ x: 300, y: 30 }, 1.5], [{ x: 500, y: 200 }, 0.75]];
  for (const [at, scale] of places.slice(0, 2)) {
    await show({ bar: 62, mark: 35, at, scale });
    near(await read(sensorsAt(tied)), { bar: 62, mark: 35 }, 1.5, `at ${at.x},${at.y}`);
  }
  // Single pictures are searched at every size right away, a window only now and then
  const { rows } = await ask('measure', { files: places.map(([at, scale]) => save(drawGame({ bar: 62, mark: 35, at, scale }))), dpi: 96, sensors: sensorsAt(tied) });
  rows.forEach(({ values }, i) => near(values, { bar: 62, mark: 35 }, 2.5, `picture at ${places[i][0].x},${places[i][0].y} × ${places[i][1]}`));
  await show({ hidden: true });
  const values = await read(sensorsAt(tied));
  assert.ok(!values.bar.seen && !values.mark.seen, 'nothing is read without the panel');
});

test('a panel that is not there does not hold anything up, and is found in any size when it comes', { skip }, async () => {
  title = null; // a picture that it has never looked for
  const sensors = sensorsAt(tied);
  await show({ hidden: true });
  const flow = flowOf({ maxMs: 6000, rules: [{ kind: 'release', key: 'MOUSE_RIGHT', value: 'bar', level: 90, late: 0 }] });
  events = [];
  const t0 = performance.now();
  await ask('live', { process: 'game', plan: { ...livePlan(flow, flow.blocks[0]), sensors: sensors.slice(0, 1) } });
  while (!events.some((e) => e.ev === 'do') && performance.now() - t0 < 2000) await sleep(5);
  const held = performance.now() - t0;
  await ask('live-stop', {});
  assert.ok(held < 150, `held after ${held.toFixed(0)} ms`);
  // Hurried looks stay short, and still get through all sizes
  await show({ bar: 62, mark: 35, scale: 0.75 });
  let longest = 0;
  let v;
  for (let i = 0; i < 60 && !v?.bar.seen; i++) {
    const t = performance.now();
    v = await ask('read', { process: 'game', sensors, isHurried: true });
    longest = Math.max(longest, performance.now() - t);
    await sleep(40);
  }
  near(v, { bar: 62, mark: 35 }, 3, 'smaller panel');
  assert.ok(longest < 400, `one look took ${longest.toFixed(0)} ms`);
});

test('a live picture is found again small, whatever it shows', { skip }, async () => {
  const sensor = { name: 'copy', kind: 'copy', dir: 'up', from: fixed(PANEL.radar), area: fixed(PANEL.small), colors: [], tolerance: 40, size: 0 };
  for (const look of [1, 2, 3]) {
    for (const copy of [50, 25, 70, 40]) {
      await show({ look, copy });
      let v;
      for (let i = 0; i < 11; i++) v = await read([{ ...sensor, name: `copy${look}` }]);
      near(v, { [`copy${look}`]: copy }, 2.5, `picture ${look}`);
    }
  }
});

test('a picture in a part of the window has a position too', { skip }, async () => {
  await show({ mark: 60 });
  const box = { x: AT.x + PANEL.column.x + 2, y: AT.y + PANEL.column.y + Math.round(PANEL.column.h * 0.4) - 7, w: 20, h: 14 };
  const looks = [{ file: save(drawGame({ mark: 60, box: 5 }).crop(box)), dpi: 96 }];
  for (const mark of [60, 30, 85]) {
    await show({ mark, box: 5 });
    near(await read([{ name: 'mark', kind: 'picture', dir: 'up', area: fixed(PANEL.column), looks, min: 0.8 }]), { mark }, 2, 'picture');
  }
});

test('recorded pictures are read like the window itself', { skip }, async () => {
  const levels = [10, 40, 90];
  const made = levels.map((bar) => save(drawGame({ bar })));
  const { rows } = await ask('measure', { files: made, dpi: 96, sensors: sensorsAt(tied), checks: [{ rules: [{ looks: [{ file: title, dpi: 96 }], min: 0.9 }], match: 'all' }] });
  rows.forEach((row, i) => {
    near(row.values, { bar: levels[i] }, 1.2, 'recorded');
    assert.equal(row.checks[0].met, true);
  });
  const { image, w, h } = await ask('sheet', { files: made, labels: ['a', 'b', 'c'], columns: 2, width: 800 });
  assert.ok(image.length > 5000 && w === W && h === H);
});

// --- Live control ---
const flowOf = (live) => normalizeFlow({
  process: 'game',
  sensors: [{ kind: 'bar', name: 'bar', dir: 'right', area: fixed(PANEL.bar), colors: [GAME.yellow] }, { kind: 'spot', name: 'box', dir: 'up', area: fixed(PANEL.column), colors: [GAME.green] }, { kind: 'spot', name: 'mark', dir: 'up', area: fixed(PANEL.column), colors: [GAME.red] }],
  blocks: [{ type: 'LIVE', ...live }]
});
async function startLive(live) {
  const flow = flowOf(live);
  events = [];
  await ask('live', { process: 'game', plan: livePlan(flow, flow.blocks[0]) });
}
const presses = () => events.filter((e) => e.ev === 'do').map((e) => `${e.verb} ${e.code}`);
async function untilOver(ms, each) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const state = await ask('live-state', {});
    if (state.isOver) return state;
    await each?.(state);
    await sleep(15);
  }
  throw new Error(`still running: ${JSON.stringify(await ask('live-state', {}))}`);
}

test('a key is held while a formula says so, and let go of at the end', { skip }, async () => {
  await show({ bar: 80 });
  await startLive({ maxMs: 5000, until: 'bar > 95', sure: 2, rules: [{ kind: 'when', key: 'A', on: 'bar < 40', off: 'bar > 60', sure: 2 }] });
  await sleep(150);
  assert.deepEqual(presses(), []);
  await show({ bar: 30 });
  await sleep(150);
  const [down] = presses();
  assert.match(down, /^KDOWN \d+$/);
  await show({ bar: 50 }); // between the two: still held
  await sleep(150);
  assert.equal(presses().length, 1);
  await show({ bar: 70 });
  await sleep(150);
  assert.deepEqual(presses(), [down, down.replace('DOWN', 'UP')]);
  await show({ bar: 20 });
  await sleep(150);
  await show({ bar: 99 });
  const over = await untilOver(2000);
  assert.equal(over.why, 'until');
  await sleep(50);
  assert.deepEqual(presses().slice(2), [down, down.replace('DOWN', 'UP')], 'nothing stays pressed');
});

test('it stops by itself when nobody asks for it any more, and on request', { skip }, async () => {
  await show({ bar: 10 });
  await startLive({ maxMs: 60000, rules: [{ kind: 'when', key: 'MOUSE_LEFT', on: 'bar < 40' }] });
  await sleep(2300);
  assert.deepEqual(presses(), ['MDOWN 1', 'MUP 1'], 'the app hangs');
  assert.equal((await ask('live-state', {})).why, 'lost');

  await startLive({ maxMs: 60000, rules: [{ kind: 'when', key: 'MOUSE_RIGHT', on: 'bar < 40' }] });
  await sleep(200);
  await ask('live-stop');
  assert.deepEqual(presses(), ['MDOWN 2', 'MUP 2'], 'stop');

  await startLive({ maxMs: 300, rules: [{ kind: 'when', key: 'MOUSE_RIGHT', on: 'bar < 40' }] });
  assert.equal((await untilOver(2000)).why, 'time');
});

test('while paused or with another window in front nothing is held', { skip }, async () => {
  await show({ bar: 10 });
  await startLive({ maxMs: 20000, rules: [{ kind: 'when', key: 'A', on: 'bar < 40' }] });
  await sleep(150);
  await ask('test-front', { process: 'chrome' });
  await sleep(200);
  const away = await ask('live-state', {});
  assert.equal(away.isAway, true);
  assert.equal(presses().length, 2);
  await ask('test-front', { process: 'Game' });
  await sleep(200);
  assert.equal(presses().length, 3);
  await ask('live-state', { isPaused: true });
  await sleep(200);
  assert.equal(presses().length, 4);
  await ask('live-stop');
  assert.equal(presses().length, 4);
});

for (const [pc, delay] of [['', 0], [', also on a slow PC', 55]]) test(`a bar that fills up is let go of at the right moment${pc}`, { skip }, async () => {
  const steps = [];
  events.length = 0;
  await ask('test-delay', { ms: delay });
  for (let bar = 2; bar <= 100; bar += 2) steps.push([bar, save(drawGame({ bar }))]);
  await ask('test-frame', { file: steps[0][1] });
  await startLive({ maxMs: 5000, rules: [{ kind: 'release', key: 'MOUSE_RIGHT', value: 'bar', level: 90, late: 0 }] });
  // 100 % in 1250 ms
  const t0 = performance.now();
  let over = null;
  while (!over && performance.now() - t0 < 1600) {
    const i = Math.min(steps.length - 1, Math.floor((performance.now() - t0) / 25));
    await ask('test-frame', { file: steps[i][1] });
    const state = await ask('live-state', {});
    if (state.isOver) over = state;
    await sleep(5);
  }
  await ask('test-delay', { ms: 0 });
  assert.equal(over?.why, 'release');
  const [down, up] = events.filter((e) => e.ev === 'do');
  assert.deepEqual([down.verb, up.verb], ['MDOWN', 'MUP']);
  const reached = (up.at - t0) / 12.5;
  assert.ok(Math.abs(reached - 90) <= 6, `let go at ${reached.toFixed(1)} instead of 90`);
});

// --- Recordings ---
test('a run is recorded with pictures, values and what it did, and old ones are cleaned up', { skip }, async () => {
  const folder = path.join(dir, 'recordings');
  const recordings = createRecordings({ dir: folder, ask });
  await show({ bar: 20 });
  const { id } = await recordings.start({ process: 'game' }, { mode: 'board', flow: { id: 'f1', name: 'Test' } });
  await startLive({ maxMs: 900, rules: [{ kind: 'when', key: 'A', on: 'bar < 40' }] });
  recordings.event({ type: 'do', text: 'Live control started' });
  for (const bar of [20, 30, 50, 60]) {
    await show({ bar });
    await ask('live-state', {});
    await sleep(220);
  }
  await untilOver(2000);
  await recordings.stop({ result: 'Finished.', isOk: true });
  const { meta, pictures, values, events: log } = recordings.get(id);
  assert.ok(pictures.length >= 3, `${pictures.length} pictures`);
  assert.ok(values.length > 20 && values.some((v) => v.held.length === 1) && values.at(-1).held.length === 0, `${values.length} looks`);
  assert.equal(meta.dpi, 96);
  assert.equal(meta.result, 'Finished.');
  assert.ok(log.some((l) => l.text === 'Live control started') && log.some((l) => /down$/.test(l.text)));
  assert.ok(Math.abs(values.at(-1).v.bar - 60) < 1.5);
  assert.ok(fs.statSync(recordings.pictureFile(id, pictures[0])).size > 1000);

  for (const wrong of ['..', '../x', '20260101-000000', '', null]) assert.throws(() => recordings.get(wrong), /Unknown recording/);
  assert.throws(() => recordings.pictureFile(id, '../../x'), /Unknown picture/);

  // 25 older ones, one of them kept
  for (let i = 0; i < 25; i++) {
    const old = path.join(folder, `20200101-0000${String(i).padStart(2, '0')}`);
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, 'meta.json'), JSON.stringify({ id: path.basename(old), bytes: 10, isKept: i === 0 }));
  }
  await recordings.start({ process: 'game' }, { mode: 'board', flow: null });
  await sleep(100);
  await recordings.stop({});
  const left = recordings.list();
  assert.ok(left.length <= 21 && left.some((r) => r.id === '20200101-000000') && left.some((r) => r.id === id), `${left.length} left`);
  recordings.remove(id);
  assert.ok(!recordings.list().some((r) => r.id === id));
});
