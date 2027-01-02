// Numbers that are written on the screen: the model and the runner, and how an AI teaches them
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFlow, digitsOf, normalizeFlow, normalizeSensor, toSensors, withSigns } from '../src/services/flowModel.js';
import { FlowRunner } from '../src/services/flowRunner.js';

const shape = (n) => `56.0.100.${n.toString(16).padStart(140, '0')}`;
const sign = (text, n = 1) => ({ text, shape: shape(n) });
const area = { x: 0.1, y: 0.1, w: 0.1, h: 0.05 };
const bait = { name: 'bait', kind: 'number', area, colors: [[250, 250, 250]], signs: [sign('1')] };

test('what was learned is kept with the value, and nothing else is', () => {
  const s = normalizeSensor({ ...bait, signs: [sign('1'), { text: '12', shape: shape(1) }, { text: '2', shape: 'x' }, null, sign(' ')] });
  assert.deepEqual(s.signs, [sign('1')]);
  assert.equal(s.tolerance, 50);
  assert.ok(!('signs' in normalizeSensor({ ...bait, kind: 'bar' })), 'other values stay as they were');
  const many = withSigns(s, Array.from({ length: 9 }, (_, i) => sign('7', i)));
  assert.deepEqual(many.signs.map((x) => x.text).join(''), '1777777', 'the newest looks of a sign stay');
  assert.equal(many.signs.at(-1).shape, shape(8));
  assert.deepEqual(digitsOf(many), { known: '17', missing: '02345689' });
  assert.deepEqual(toSensors(normalizeFlow({ sensors: [bait] }), ['bait'])[0].signs, [sign('1')]);
});

test('a flow says that the digits have to be learned first', () => {
  const flow = (signs) => normalizeFlow({ name: 'a', process: 'game', sensors: [{ ...bait, signs }], blocks: [{ type: 'IF', conditions: [{ formula: 'bait < 3' }], then: [{ type: 'STOP' }] }] });
  assert.match(analyzeFlow(flow([]), { mode: 'pc' }).map((p) => p.text).join(), /learns the digits/);
  assert.deepEqual(analyzeFlow(flow([sign('1')]), { mode: 'pc' }), []);
});

test('before it was read for the first time it is unknown, and not 0', async () => {
  let reading = { value: null, seen: false };
  let now = 0;
  const log = [];
  const flow = normalizeFlow({
    process: 'game', loopMode: 'count', targetLoops: 3, sensors: [bait],
    blocks: [
      { type: 'IF', conditions: [{ formula: 'bait = 0' }], then: [{ type: 'SET', name: 'empty', formula: 'empty + 1' }] },
      { type: 'IF', conditions: [{ formula: 'bait > 0', not: true }], then: [{ type: 'SET', name: 'none', formula: 'none + 1' }] },
      { type: 'SET', name: 'start', formula: 'bait' }
    ]
  });
  const runner = new FlowRunner({
    now: () => now, sleep: async (ms) => { now += ms; },
    eyes: { front: async () => ({ process: 'game', x: 0, y: 0, w: 800, h: 600, isFront: true }), read: async () => ({ bait: runner.state.round === 1 ? reading : runner.state.round === 2 ? { value: 12, seen: true } : { value: 12, seen: false } }) },
    hands: { isDry: true, start: async () => {}, release: async () => {}, stop: async () => {} }, onLog: (e) => log.push(e.text), onAlert: () => {}
  });
  const r = await runner.run(flow);
  assert.ok(r.ok, r.text);
  assert.deepEqual([runner.state.values.empty, runner.state.values.none], [undefined, undefined]);
  assert.equal(runner.state.values.start, 12, 'and a number that is covered for a moment keeps its last value');
  assert.ok(log.some((l) => /start: bait = not seen/.test(l)), log.join('\n'));
});

test('an AI sees what it taught from, and a digit with two names is corrected', async () => {
  const answers = [
    { learned: { count: 3, signs: [sign('2', 2), sign('9', 9), sign('4', 3)], wrong: [] }, image: 'AAAA' },
    { learned: { count: 3, signs: [sign('3', 3)], wrong: [{ text: '3', was: '4', shape: shape(3) }] }, image: 'AAAA' },
    { learned: { count: 3, signs: [], wrong: [], alike: '98' }, image: 'AAAA' }
  ];
  const asked = [];
  globalThis.window = { electronAPI: { flow: new Proxy({}, { get: (_, name) => async (q) => { if (name === 'learn') asked.push(q); return { ok: true, result: name === 'learn' ? answers[asked.length - 1] : {} }; } }) }, addEventListener() {}, removeEventListener() {} };
  const { createAiTools, aiWindow } = await import('../src/services/aiTools.js');
  const tools = createAiTools({ getApp: () => ({ store: { latest: () => null, flush() {}, flows: [] }, profiles: [], isBusy: () => false, wantedMode: 'window' }), askRun: async () => null });
  aiWindow.set('game');
  const teach = async (says) => { const r = await tools.call('teach_number', { value: { ...bait, signs: undefined }, says }); assert.ok(!r.isError, r.content[0].text); assert.equal(r.content[1].type, 'image'); return JSON.parse(r.content[0].text); };
  assert.equal((await teach('294')).knows, '249');
  const second = await teach('293');
  assert.equal(second.knows, '239', 'the wrong name is gone');
  assert.match(second.corrected[0], /taught as 4 before, now it is 3/);
  assert.deepEqual(asked[1].sensor.signs.map((x) => x.text).join(''), '294');
  const third = await teach('298');
  assert.match(third.why, /look the same/);
});
