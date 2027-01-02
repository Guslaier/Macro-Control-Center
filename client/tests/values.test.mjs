// Formulas, values, and the blocks that use them. No screen and no board needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asComparison, compile, evaluate, isName, renameIn, showValue } from '../src/services/formula.js';
import {
  analyzeFlow, compileFor, createBlock, findBlock, freeName, insertBlocks, livePlan, moveBlock, normalizeFlow, normalizeSensor, picturesOf, renameSensor, toQuery, toSensors, valueNames
} from '../src/services/flowModel.js';
import { FlowRunner } from '../src/services/flowRunner.js';
import { heldName, heldSpans, lastBefore, linesOf, stretches, thinOut } from '../src/services/recordings.js';

const work = (text, values = {}, about) => {
  const c = compile(text, { known: Object.keys(values), readings: Object.keys(values), live: true });
  assert.ok(c.ok, `${text}: ${c.error}`);
  return evaluate(c.steps, { value: (n) => values[n], about, random: () => 0.5 });
};

test('formulas follow the usual rules', () => {
  const cases = {
    '1 + 2 * 3': 7, '(1 + 2) * 3': 9, '-2 ^ 2': -4, '2 ^ 3 ^ 2': 512, '10 - 4 - 3': 3, '7 % 3': 1, '-1 % 5': 4, '12 / 4 / 3': 1,
    '1 < 2 and 2 < 1': 0, '1 < 2 or 2 < 1': 1, 'not 1 > 2': 1, 'not (1 and 0)': 1, '3 = 3': 1, '3 != 3': 0, '0.1 + 0.2 == 0.3': 1,
    'min(3, 2)': 2, 'max(3, 2)': 3, 'abs(-4)': 4, 'round(2.6)': 3, 'floor(2.6)': 2, 'ceil(2.1)': 3, 'clamp(15, 0, 10)': 10, 'if(1 > 2, 5, 6)': 6, 'random(10, 20)': 15,
    '1 / 0': 0, '5 ≤ 5': 1, '6 × 7 ÷ 2': 21, 'true and not false': 1, '.5 + 1.': 1.5
  };
  for (const [text, want] of Object.entries(cases)) assert.ok(Math.abs(work(text) - want) < 1e-9, `${text} = ${work(text)}`);
  assert.equal(work('bar < 30 and count >= 2', { bar: 20, count: 2 }), 1);
  assert.equal(work('แถบ + 1', { แถบ: 4 }), 5, 'Thai names');
  assert.equal(work('แถบ < 5 และ ไม่ แถบ < 2', { แถบ: 4 }), 1, 'Thai words');
  assert.equal(work('speed(bar) + ahead(bar, 0.5)', { bar: 1 }, (what, name, s) => (what === 'speed' ? 10 : 20 + s)), 30.5);
});

test('mistakes in formulas are explained, and nothing else can be run', () => {
  const error = (text, options) => compile(text, { known: ['bar'], readings: ['bar'], ...options }).error;
  assert.match(error(''), /Type a formula/);
  assert.match(error('bar <'), /missing at the end/);
  assert.match(error('(bar'), /"\)" is missing at the end/);
  assert.match(error('fish > 2'), /no value called "fish"/);
  assert.match(error('speed(bar)'), /only works in the "Live control"/);
  assert.match(error('seen(2)'), /needs the name of something read/);
  assert.match(error('bar bar'), /does not fit here/);
  assert.match(error('bar; alert(1)'), /not understood/);
  assert.match(error('1 +'.repeat(200)), /too long/);
  assert.match(error('('.repeat(40)), /too long/);
  for (const bad of ['constructor', '__proto__', 'bar.x', 'bar[0]', '`x`', '"x"']) assert.ok(error(bad), bad);
  for (const name of ['bar', 'แถบ', 'x1', '_a', 'น้ำ']) assert.ok(isName(name), name);
  for (const name of ['', '1a', 'a b', 'and', 'min', 'time', 'speed', 'a-b', 'x'.repeat(25)]) assert.ok(!isName(name), name);
});

test('simple comparisons can be edited without typing a formula', () => {
  assert.deepEqual(asComparison(' bar <= 30.5 '), { name: 'bar', op: '<=', number: 30.5 });
  assert.deepEqual(asComparison('rounds > 3'), { name: 'rounds', op: '>', number: 3 });
  for (const text of ['bar < other', 'bar < 30 and x > 1', '30 > bar', 'bar', 'min < 3', '']) assert.equal(asComparison(text), null, text);
  assert.equal(renameIn('bar + bar2 + seen(bar)', 'bar', 'x'), 'x + bar2 + seen(x)');
  assert.deepEqual([3, 41.68, 0.0183, 1234.5, 0].map(showValue), ['3', '41.7', '0.0183', '1235', '0']);
});

// --- The model ---
const look = { id: 'a'.repeat(16), dpi: 96, w: 20, h: 10 };
const area = { x: 0.1, y: 0.1, w: 0.2, h: 0.1 };
const bar = { kind: 'bar', name: 'bar', area, colors: [[1, 2, 3]] };
const flowOf = (blocks, more = {}) => normalizeFlow({ process: 'game', sensors: [bar, { ...bar, name: 'box' }], blocks, ...more });
const IFV = (formula, then = [], other = [], more = {}) => ({ type: 'IF', conditions: [{ formula }], then, else: other, ...more });
const SET = (name, formula) => ({ type: 'SET', name, formula });
const KEY = (key) => ({ type: 'KEY', key, duration: 5 });
const problemsOf = (flow, mode) => analyzeFlow(flow, { mode }).map((p) => p.text);

test('values from a file are cleaned up', () => {
  const s = normalizeSensor({ kind: 'evil', name: 'x'.repeat(99), area: { x: -1, y: 0, w: 9, h: 1 }, colors: [[300, -1, 'x'], 'red', [1, 2]], tolerance: 999, looks: [{ id: '../x' }, look], min: 7, size: 1e9 });
  assert.equal(s.kind, 'bar');
  assert.equal(s.name.length, 24);
  assert.deepEqual(s.area, { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(s.colors, [[255, 0, 0]]);
  assert.deepEqual([s.tolerance, s.looks.length, s.min, s.size], [160, 1, 0.99, 300]);
  const tied = normalizeSensor({ ...bar, area: { x: -30, y: 4, w: 50, h: 60, on: { ...look, winW: 800, winH: 600 } } });
  assert.deepEqual(tied.area, { x: -30, y: 4, w: 50, h: 60, on: { ...look, winW: 800, winH: 600 } });
  assert.equal(normalizeSensor({ ...bar, area: { x: 0, y: 0, w: 50, h: 60, on: { id: 'nonsense' } } }).area.on, undefined);
  assert.equal(normalizeFlow({ mode: 'evil' }).mode, '');
  assert.equal(normalizeFlow({ mode: 'pc' }).mode, 'pc');
  // Flows from before have none of this
  assert.deepEqual(normalizeFlow({ blocks: [{ type: 'CLICK' }] }).sensors, []);
});

test('choices stay inside of their block', () => {
  const flow = flowOf([{ type: 'SELECT', cases: [{ type: 'CASE', conditions: [{ formula: 'bar < 3' }] }, { type: 'KEY' }] }, { type: 'CASE' }, { type: 'KEY' }]);
  assert.deepEqual(flow.blocks.map((b) => b.type), ['SELECT', 'KEY']);
  const [select, key] = flow.blocks;
  assert.deepEqual(select.cases.map((b) => b.type), ['CASE']);
  assert.equal(moveBlock(flow, select.cases[0].id, { index: 0 }), flow, 'not out of it');
  assert.equal(moveBlock(flow, key.id, { parentId: select.id, branch: 'cases', index: 0 }), flow, 'nothing else into it');
  const moved = moveBlock(flow, key.id, { parentId: select.cases[0].id, branch: 'then', index: 0 });
  assert.equal(findBlock(moved, key.id).parent.type, 'CASE');
});

test('what is missing is said before a run', () => {
  assert.deepEqual(problemsOf(flowOf([IFV('bar < 30', [SET('n', 'n + 1')])])), []);
  assert.match(problemsOf(flowOf([IFV('fish < 30')]))[0], /no value called "fish"/);
  assert.match(problemsOf(flowOf([SET('bar', '1')])).join(), /is read from the screen/);
  assert.match(problemsOf(flowOf([SET('1x', '1')]))[0], /letters and digits/);
  assert.match(problemsOf(flowOf([KEY('A')], { sensors: [bar, bar] }))[0], /used twice/);
  assert.match(problemsOf(flowOf([KEY('A')], { sensors: [{ ...bar, colors: [] }] }))[0], /Choose the color/);
  assert.match(problemsOf(flowOf([KEY('A')], { sensors: [{ ...bar, area: null }] }))[0], /part of the window/);
  assert.match(problemsOf(flowOf([{ type: 'SELECT' }]))[0], /something to wait for/);
  assert.match(problemsOf(flowOf([{ type: 'LIVE' }]))[0], /Add a key/);
  const live = (rule) => flowOf([{ type: 'LIVE', rules: [rule] }]);
  assert.deepEqual(problemsOf(live({ kind: 'follow', key: 'MOUSE_RIGHT', value: 'box', target: 'bar' })), []);
  assert.match(problemsOf(live({ kind: 'follow', key: 'A', value: 'nothing', target: 'bar' }))[0], /which value/);
  assert.match(problemsOf(live({ kind: 'follow', key: 'A', value: 'box' }))[0], /target/);
  assert.match(problemsOf(live({ kind: 'when', key: 'A' }))[0], /when the key is held/);
  assert.match(problemsOf(live({ kind: 'when', key: 'nonsense', on: 'bar < 3' }))[0], /Choose a key/);
  assert.match(problemsOf(live({ kind: 'when', key: 'MOUSE_RIGHT', on: 'bar < 3' }), 'mumu')[0], /only knows taps/);
  assert.match(problemsOf(flowOf([{ type: 'CLICK', action: 'DOWN', place: { kind: 'point' } }]))[0], /Choose the spot/);
  assert.deepEqual(problemsOf(flowOf([{ type: 'CLICK', action: 'UP', place: { kind: 'point' } }])), [], 'letting go needs no place');
});

test('a value can get another name, and formulas follow', () => {
  const flow = flowOf([IFV('bar < 30', [SET('n', 'bar + box')]), { type: 'LIVE', until: 'age(bar) > 1', rules: [{ kind: 'follow', value: 'bar', target: 'box + 1' }] }]);
  const next = renameSensor(flow, flow.sensors[0].id, 'fill');
  assert.equal(next.blocks[0].conditions[0].formula, 'fill < 30');
  assert.equal(next.blocks[0].then[0].formula, 'fill + box');
  assert.deepEqual([next.blocks[1].until, next.blocks[1].rules[0].value, next.blocks[1].rules[0].target], ['age(fill) > 1', 'fill', 'box + 1']);
  assert.deepEqual(problemsOf(next), []);
  assert.equal(renameSensor(flow, flow.sensors[0].id, 'box').blocks[0].conditions[0].formula, 'bar < 30', 'a taken name changes no formula');
  assert.deepEqual(valueNames(flow), ['bar', 'box', 'n']);
  assert.equal(freeName(flow, 'bar'), 'bar2');
});

test('pictures of values and panels are kept, and conditions about values need none', () => {
  const on = { ...look, winW: 1, winH: 1 };
  const flow = flowOf([{ type: 'IF', area: { x: 1, y: 1, w: 9, h: 9, on: { ...on, id: 'b'.repeat(16) } }, conditions: [{ formula: 'bar < 1' }, { looks: [{ ...look, id: 'c'.repeat(16) }] }] }], { sensors: [{ ...bar, kind: 'picture', looks: [look], area: { ...area, on: { ...on, id: 'd'.repeat(16) } } }] });
  assert.deepEqual(picturesOf(flow).map((id) => id[0]).sort(), ['a', 'b', 'c', 'd']);
  assert.equal(toQuery(flow, flow.blocks[0]).rules.length, 1);
  assert.deepEqual(toSensors(flow, ['bar']).map((s) => [s.name, s.id]), [['bar', undefined]]);
});

// --- Running ---
function world(flow, { bars = [50], seen = true, front = true, live } = {}) {
  const w = { t: 0, did: [], log: [], states: [], reads: 0, front, lives: [] };
  const act = (...x) => w.did.push(x.join(' '));
  const eyes = {
    front: async () => ({ process: w.front ? 'game' : 'other', x: 0, y: 0, w: 800, h: 600, ...(w.isFront === undefined ? {} : { isFront: w.isFront }) }),
    cursor: async () => ({ x: 400, y: 300 }),
    at: async () => ({ process: 'game', front: 'game' }),
    find: async () => ({ met: false, spot: null, scores: [0.2] }),
    read: async ({ sensors }) => {
      w.t += 5;
      const v = typeof bars === 'function' ? bars(w.t) : bars[Math.min(w.reads, bars.length - 1)];
      w.reads += 1;
      return Object.fromEntries(sensors.map((s) => [s.name, v === null ? { value: null, seen: false } : { value: v, seen }]));
    },
    live: async (q) => { w.lives.push(q); },
    liveState: async (q) => live(w, q),
    liveStop: async () => act('live stop')
  };
  const hands = {
    isDry: false, start: async () => act('start'), stop: async () => act('stop'), release: async () => act('release'),
    key: async (code, down) => act('key', code, down ? 'down' : 'up'), button: async (code, down) => act('button', code, down ? 'down' : 'up'),
    move: async () => {}, moveTo: async (x, y) => act('to', x, y), passBy: async () => {}, wheel: async () => {}
  };
  w.runner = new FlowRunner({ eyes, hands, now: () => w.t, random: () => 0.5, sleep: async (ms) => { w.t += ms; w.onSleep?.(); await null; }, onLog: (l) => w.log.push(l), onChange: (s) => w.states.push(s) });
  w.run = () => w.runner.run(flow);
  return w;
}
const keysOf = (w) => w.did.filter((d) => /^key .* down$/.test(d)).length;
const texts = (w) => w.log.map((l) => l.text);

test('a flow counts, calculates and decides by values', async () => {
  const flow = flowOf([{ type: 'REPEAT', forever: true, body: [SET('n', 'n + 1'), IFV('n >= 3 and bar > 40', [{ type: 'BREAK' }]), KEY('A')] }, SET('end', 'n * 10 + bar')]);
  const w = world(flow, { bars: [50] });
  assert.deepEqual(await w.run(), { ok: true, text: 'Finished.' });
  assert.equal(keysOf(w), 2);
  assert.ok(texts(w).includes('end = 80'), texts(w).join(' | '));
  assert.equal(w.states.at(-1).values.n, 3);
});

test('waiting for a value, and what was not seen keeps its last value', async () => {
  const flow = flowOf([IFV('bar < 20', [KEY('A')], [KEY('B')], { waitMs: 5000 })]);
  const w = world(flow, { bars: [80, 50, null, 10] });
  await w.run();
  assert.equal(keysOf(w), 1);
  assert.match(texts(w).join(), /Yes \(bar = 10\)/);
  const never = world(flow, { bars: [80] });
  await never.run();
  assert.ok(never.t >= 5000 && never.t < 6000, `${never.t} ms`);
});

test('the first of several things decides', async () => {
  const flow = flowOf([{ type: 'SELECT', waitMs: 4000, cases: [{ type: 'CASE', conditions: [{ formula: 'bar > 90' }], then: [SET('came', '1')] }, { type: 'CASE', conditions: [{ formula: 'bar < 10' }], then: [SET('came', '2')] }], else: [SET('came', '3')] }]);
  for (const [bars, want] of [[[50, 50, 50, 5], 2], [[50, 50, 95], 1], [[50], 3]]) {
    const w = world(flow, { bars });
    await w.run();
    assert.equal(w.states.at(-1).values.came, want);
  }
});

test('a loop ends after its time, also in the middle of waiting, and the flow goes on', async () => {
  const flow = flowOf([{ type: 'REPEAT', forever: true, maxMs: 3000, body: [IFV('bar > 90', [], [], { waitMs: 60000 })] }, KEY('A')]);
  const w = world(flow);
  assert.equal((await w.run()).ok, true);
  assert.ok(w.t >= 3000 && w.t < 4000, `${w.t} ms`);
  assert.equal(keysOf(w), 1);
});

test('a mouse button is held until it is let go of, and pressed again when the window comes back', async () => {
  const flow = flowOf([{ type: 'CLICK', action: 'DOWN', button: 'right', place: { kind: 'here' } }, { type: 'WAIT', ms: 1000 }, { type: 'CLICK', action: 'UP', button: 'right' }]);
  const w = world(flow);
  let step = 0;
  w.onSleep = () => {
    if (step === 0 && w.t > 400) { step = 1; w.front = false; }
    if (step === 1 && w.t > 1500) { step = 2; w.front = true; }
  };
  await w.run();
  assert.deepEqual(w.did.filter((d) => /button|release/.test(d)), ['button 2 down', 'release', 'button 2 down', 'button 2 up']);

  // In the background nothing waits, but games let go of everything when the front changes
  const b = world(flow);
  b.isFront = false;
  b.onSleep = () => { if (b.t > 500) b.isFront = true; };
  await b.run();
  assert.deepEqual(b.did.filter((d) => /button/.test(d)), ['button 2 down', 'button 2 down', 'button 2 up']);
});

test('live control gets everything it needs and ends cleanly', async () => {
  const rules = [{ kind: 'follow', key: 'MOUSE_RIGHT', value: 'box', target: 'bar + shift', lead: 180, dead: 1.5 }, { kind: 'when', key: 'A', on: 'bar < 20', off: 'bar > 30', sure: 3 }, { kind: 'release', key: 'B', value: 'bar', level: 95, late: 20 }];
  const flow = flowOf([SET('shift', '2'), { type: 'LIVE', maxMs: 9000, until: 'age(box) > 0.5', sure: 4, rules, else: [KEY('C')] }]);
  const run = async (why, more) => {
    const w = world(flow, { live: (me) => ({ isOver: me.t > 500, why: me.t > 500 ? why : '', fps: 58.2, values: { bar: { value: 33, seen: true }, box: { value: 20, seen: true } }, isAway: false, error: null, ...more }) });
    return { w, result: await w.run() };
  };
  const { w } = await run('until');
  const { plan, isDry } = w.lives[0];
  assert.equal(isDry, false);
  assert.deepEqual(plan.values, { shift: 2 });
  assert.deepEqual(plan.sensors.map((s) => s.name), ['bar', 'box']);
  assert.deepEqual(plan.rules.map((r) => [r.code, r.isButton, r.sure, !!r.on, !!r.off, !!r.at]), [[2, true, 1, true, true, false], [plan.rules[1].code, false, 3, true, true, false], [plan.rules[2].code, false, 1, false, false, true]]);
  assert.deepEqual([plan.sure, plan.maxMs, Array.isArray(plan.until)], [4, 9000, true]);
  assert.equal(keysOf(w), 0, 'the end that was asked for');
  assert.ok(w.did.includes('live stop'));
  assert.equal(w.states.at(-1).values.bar, 33);
  assert.ok(w.states.some((s) => s.fps === 58));

  assert.equal(keysOf((await run('time')).w), 1, 'the time was over');
  const broken = await run('', { error: 'The screen could not be read.' });
  assert.deepEqual([broken.result.ok, broken.result.text], [false, 'The screen could not be read.']);
  assert.ok(broken.w.did.includes('live stop'));
});

test('live control steers towards the target, seen through the same formulas', () => {
  const flow = flowOf([{ type: 'LIVE', rules: [{ kind: 'follow', key: 'A', value: 'box', target: 'bar', lead: 200, targetLead: 0, shift: 0, dead: 1 }] }]);
  const [rule] = livePlan(flow, flow.blocks[0]).rules;
  const at = (box, target, speed, age = 0) => {
    const see = { value: (n) => (n === 'box' ? box : target), about: (what, n, s) => (what === 'age' ? age : what === 'ahead' ? (n === 'box' ? box + speed * s : target) : speed) };
    return [evaluate(rule.on, see), evaluate(rule.off, see)];
  };
  assert.deepEqual(at(40, 60, 0), [1, 0], 'too low: hold');
  assert.deepEqual(at(70, 60, 0), [0, 1], 'too high: let go');
  assert.deepEqual(at(50, 60, 100), [0, 1], 'it will be there by itself');
  assert.deepEqual(at(60, 60, 0), [0, 0], 'on target: as it was');
  assert.deepEqual(at(40, 60, 0, 1), [0, 1], 'not seen for a while: let go');
});

// --- What the recordings screen shows ---
test('recorded values become lines with gaps, and short peaks stay', () => {
  const rows = [{ t: 0, v: { a: 1 }, seen: ['a'] }, { t: 10, v: { a: 2 }, seen: [] }, { t: 20, v: { a: 3, b: 5 }, seen: ['a', 'b'] }];
  const lines = linesOf(rows);
  assert.deepEqual(lines.get('a').map((p) => p.v), [1, null, 3]);
  assert.deepEqual(stretches(lines.get('a')).map((p) => p.length), [1, 1]);
  const long = Array.from({ length: 10000 }, (_, i) => ({ t: i, v: i === 5555 ? 99 : 10 }));
  const thin = thinOut(long, 500);
  assert.ok(thin.length <= 510 && thin.some((p) => p.v === 99));
  assert.deepEqual(thin.map((p) => p.t), [...thin.map((p) => p.t)].sort((a, b) => a - b));
  assert.deepEqual([lastBefore([1, 5, 9], 6, (x) => x), lastBefore([1, 5, 9], 0, (x) => x), lastBefore([1, 5, 9], 99, (x) => x)], [5, null, 9]);
});

test('keys that were held become bars', () => {
  const spans = heldSpans([{ t: 0, held: [] }, { t: 10, held: [-2] }, { t: 30, held: [-2, 5] }, { t: 40, held: [5] }, { t: 50, held: null }, { t: 60, held: [5] }]);
  assert.deepEqual([...spans], [[-2, [[10, 40]]], [5, [[30, 60]]]]);
  assert.match(heldName(-2), /right/i);
});
