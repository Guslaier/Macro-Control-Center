// Values read from drawn games by the real ScreenFinder.exe, live control and recordings with them.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { GAME, PANEL, drawGame, drawWindow } from './helpers/screens.mjs';
import { livePlan, normalizeFlow, withSigns } from '../src/services/flowModel.js';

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
  // There is none of a color in a panel that is gone. A place only keeps its last number.
  assert.deepEqual([values.share.value, values.share.seen], [0, false]);
  near({ mark: { ...values.mark, seen: true } }, { mark: 35 }, 1.5, 'the last');
});

test('a key that is held for a color is let go of when its panel closes', { skip }, async () => {
  title = null; // the test before has just seen the other one in another size
  await show({ bar: 60 });
  const flow = normalizeFlow({
    process: 'game', sensors: [{ kind: 'share', name: 'share', area: fixed(PANEL.bar), colors: [GAME.yellow] }],
    blocks: [{ type: 'LIVE', maxMs: 6000, rules: [{ kind: 'when', key: 'D', on: 'share > 12', sure: 1 }] }]
  });
  events = [];
  await ask('live', { process: 'game', plan: { ...livePlan(flow, flow.blocks[0]), sensors: sensorsAt(tied).slice(3) } });
  const until = async (count) => { for (const end = performance.now() + 1500; presses().length < count && performance.now() < end;) await sleep(5); };
  await until(1);
  await show({ hidden: true });
  const closedAt = performance.now();
  await until(2);
  const took = performance.now() - closedAt, done = presses();
  await ask('live-stop', {});
  assert.equal(done.length, 2, `${done}`);
  assert.ok(took < 200, `let go after ${took.toFixed(0)} ms`);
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

// Digits as games draw them: 5 pixels wide, white with a dark shadow. The 4 and the 9 only differ by the gap at the top.
const FONT = {
  0: '11111 1...1 1...1 1...1 1...1 1...1 1...1 11111', 1: '..1.. .11.. ..1.. ..1.. ..1.. ..1.. ..1.. .111.', 2: '11111 ....1 ....1 11111 1.... 1.... 1.... 11111',
  3: '11111 ....1 ....1 .1111 ....1 ....1 ....1 11111', 4: '1...1 1...1 1...1 11111 ....1 ....1 ....1 ....1', 5: '11111 1.... 1.... 11111 ....1 ....1 ....1 11111',
  6: '11111 1.... 1.... 11111 1...1 1...1 1...1 11111', 7: '11111 ....1 ....1 ....1 ....1 ....1 ....1 ....1', 8: '11111 1...1 1...1 11111 1...1 1...1 1...1 11111',
  9: '11111 1...1 1...1 11111 ....1 ....1 ....1 ....1', x: '..... ..... ..... 1...1 .1.1. ..1.. .1.1. 1...1', ',': '. . . . . . 1 1', '.': '. . . . . . . 1', ':': '. . 1 . . 1 . .', '-': '... ... ... 111 ... ... ... ...', K: '1..1. 1.1.. 11... 11... 1.1.. 1.1.. 1..1. 1..1.'
};
function write(text, { scale = 1, on = [90, 70, 50], ink = [252, 252, 252] } = {}) {
  const c = drawWindow();
  c.rect(300, 200, 200, 60, on);
  for (const [color, d] of [[on.map((v) => v >> 2), scale], [ink, 0]]) {
    let x = 310;
    for (const sign of text) {
      const rows = FONT[sign].split(' ');
      rows.forEach((row, j) => [...row].forEach((dot, i) => { if (dot === '1') c.rect(x + i * scale + d, 210 + j * scale + d, scale, scale, color); }));
      x += (rows[0].length + 2) * scale;
    }
  }
  return ask('test-frame', { file: save(c) });
}
const amount = (signs = []) => ({ name: 'n', kind: 'number', area: { x: 305 / W, y: 205 / H, w: 190 / W, h: 50 / H }, colors: [[252, 252, 252]], tolerance: 50, signs });
const readNumber = async (signs) => (await ask('read', { process: 'game', sensors: [amount(signs)] })).n;
async function teach(signs, says) {
  const r = await ask('learn', { process: 'game', sensors: [amount(signs)], says });
  signs.push(...r.signs);
  return r;
}

test('a number is read once its digits were learned, and never guessed', { skip }, async () => {
  const signs = [];
  await write('x290');
  assert.deepEqual([(await readNumber(signs)).value, (await readNumber(signs)).text], [null, '????']);
  const first = await teach(signs, 'x290');
  assert.deepEqual([first.count, first.signs.map((s) => s.text).join('')], [4, 'x290']);
  let n = await readNumber(signs);
  assert.deepEqual([n.value, n.seen, n.text], [290, true, 'x290']);
  assert.ok(Math.abs(n.hit.x - 310) <= 1 && Math.abs(n.hit.h - 8) <= 1);
  await write('x204');
  n = await readNumber(signs);
  assert.deepEqual([n.value, n.seen, n.text], [290, false, 'x20?'], 'a 4 that was never learned is no 9, and the last number stays');
  await write('x1345678');
  await teach(signs, 'x1345678');
  for (const text of ['0', '7', '299', '204', '1849', '50607']) {
    await write(text);
    assert.equal((await readNumber(signs)).value, Number(text));
  }
  await write('298', { scale: 3 });
  assert.equal((await readNumber(signs)).value, 298, 'larger');
  await write('298', { on: [250, 250, 250] });
  assert.deepEqual([(await readNumber(signs)).seen, (await readNumber(signs)).text], [false, ''], 'white on white');
  assert.deepEqual(await teach(signs, '12'), { count: 0, signs: [], wrong: [] });
});

test('a digit that was taught as another one is corrected, and not lost', { skip }, async () => {
  const signs = [];
  await write('293');
  await teach(signs, '294'); // it was still 294 when somebody looked
  assert.equal((await readNumber(signs)).text, '294');
  const r = await teach(signs, '293');
  assert.deepEqual([r.signs.map((s) => s.text), r.wrong.map((w) => [w.text, w.was])], [['3'], [['3', '4']]]);
  const right = withSigns(amount(signs.slice(0, 3)), r.signs, r.wrong).signs;
  assert.deepEqual(right.map((s) => s.text).join(''), '293');
  assert.equal((await readNumber(right)).value, 293);
  await write('294');
  assert.equal((await readNumber(right)).text, '29?');
  await write('299');
  const two = await teach([], '298');
  assert.deepEqual([two.signs, two.alike], [[], '98'], 'one picture can not have two names for the same sign');
  const { learned, image } = await ask('learn', { process: 'game', sensors: [amount(right)], says: '299', withImage: true });
  assert.equal(learned.count, 3);
  assert.match(image, /^\/9j\//, 'with the picture that it learned from');
});

test('thousands, decimals, units, times and minus', { skip }, async () => {
  const signs = [];
  for (const text of ['0123456789', '1,', '1.', '1:1', '1-', '1K']) { await write(text); await teach(signs, text); }
  for (const [text, value] of [['1,250', 1250], ['3.5', 3.5], ['1.5K', 1500], ['1:05', 65], ['1:02:03', 3723], ['-12', -12], ['12-20', 12]]) {
    await write(text);
    assert.equal((await readNumber(signs)).value, value, text);
  }
});

test('live control holds nothing for a number that was never read', { skip }, async () => {
  const signs = [];
  await write('27');
  await teach(signs, '27');
  await write('35'); // not known
  const flow = normalizeFlow({ process: 'game', sensors: [{ ...amount(signs), id: 'r1' }], blocks: [{ type: 'LIVE', maxMs: 900, until: 'n = 0', sure: 1, rules: [{ kind: 'when', key: 'A', on: 'n < 30' }] }] });
  events = [];
  await ask('live', { process: 'game', plan: livePlan(flow, flow.blocks[0]), isDry: false });
  let s;
  do { await sleep(40); s = await ask('live-state', {}); } while (!s.isOver);
  assert.deepEqual([s.why, events.filter((e) => e.ev === 'do').length], ['time', 0]);
  await write('27');
  events = [];
  await ask('live', { process: 'game', plan: livePlan(flow, flow.blocks[0]), isDry: false });
  do { await sleep(40); s = await ask('live-state', {}); } while (!s.isOver);
  assert.deepEqual(events.filter((e) => e.ev === 'do').map((e) => e.verb), ['KDOWN', 'KUP']);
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
test('only the last seconds are kept in memory, until something goes wrong', { skip }, async () => {
  const folder = path.join(dir, 'clips');
  const recordings = createRecordings({ dir: folder, ask });
  const bar = sensorsAt(fixed).find((s) => s.name === 'bar');
  await show({ bar: 10 });
  assert.deepEqual(await recordings.start({ process: 'game' }, { mode: 'board', flow: { id: 'f1', name: 'Test' }, isLookBack: true }), { id: null });
  recordings.event({ type: 'do', text: 'before' });
  for (const n of [20, 35, 50, 65]) {
    await show({ bar: n });
    await ask('read', { process: 'game', sensors: [bar] });
    await sleep(300);
  }
  assert.deepEqual(fs.readdirSync(folder), [], 'nothing is written yet');
  const [first, same] = await Promise.all([recordings.clip({ why: 'missed it' }), recordings.clip({ why: 'again' })]);
  assert.ok(first.isNew && !same.isNew && first.id === same.id, 'twice at once is one clip');
  const { meta, pictures, values, events: log } = recordings.get(first.id);
  assert.deepEqual([meta.kind, meta.result, meta.flow.id, meta.pictures], ['clip', 'missed it', 'f1', pictures.length]);
  assert.ok(pictures.length >= 3, `${pictures.length} pictures`); // a busy PC leaves one out
  assert.ok(fs.statSync(recordings.pictureFile(first.id, pictures[0])).size > 1000);
  assert.equal(values.length, 4);
  assert.ok(Math.abs(values[3].v.bar - 65) < 1.5 && values[3].t <= meta.endedAt - meta.startedAt);
  assert.deepEqual(log.map((e) => e.text), ['before', 'missed it']);
  await recordings.stop({ result: 'Finished.' });
  assert.equal(recordings.list().length, 1, 'the run itself is not kept');
  // In a run that is recorded anyway it is only a mark
  const { id } = await recordings.start({ process: 'game' }, { mode: 'board', flow: null });
  assert.deepEqual(await recordings.clip({ why: 'here' }), { id, isNew: false });
  await recordings.stop({});
  assert.ok(recordings.get(id).events.some((e) => e.type === 'mark' && e.text === 'here'));
  // Many clips do not push out whole runs
  for (let i = 0; i < 30; i++) {
    const old = path.join(folder, `20200101-0000${String(i).padStart(2, '0')}`);
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, 'meta.json'), JSON.stringify({ id: path.basename(old), bytes: 10, kind: i < 25 ? 'clip' : undefined }));
  }
  await recordings.start({ process: 'game' }, { mode: 'board', flow: null });
  await recordings.stop({});
  const left = recordings.list();
  assert.deepEqual([left.filter((r) => r.kind === 'clip').length, left.filter((r) => r.kind !== 'clip').length], [20, 7]);
});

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
