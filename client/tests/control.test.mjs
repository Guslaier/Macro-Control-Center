// How a flow goes on: several looks in a row, loops until something is there, switched off blocks, next round, functions
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFunction, analyzeFlow, callCounts, conditionsFromPictures, countBlocks, createBlock, duplicateBlock, findBlock, insertBlocks, leavable, moveBlock, normalizeFlow, notesOf, picturesOf, removeFunction,
  sourceOf, updateBlock
} from '../src/services/flowModel.js';
import { FlowRunner } from '../src/services/flowRunner.js';

const look = (n) => ({ id: String(n).padStart(16, '0'), dpi: 96, w: 100, h: 30 });
const IFV = (formula, then = [], other = [], more = {}) => ({ type: 'IF', conditions: [{ formula }], then, else: other, ...more });
const SET = (name, formula) => ({ type: 'SET', name, formula });
const KEY = (key) => ({ type: 'KEY', key, duration: 5 });
const CALL = (functionId) => ({ type: 'CALL', functionId });
const float = { kind: 'share', name: 'float', area: { x: 0, y: 0, w: 1, h: 1 }, colors: [[1, 2, 3]] };
const flowOf = (blocks, more = {}) => normalizeFlow({ process: 'game', sensors: [float], blocks, ...more });
const problemsOf = (flow) => analyzeFlow(flow, { mode: 'pc' }).map((p) => p.text);

/** `float` answers what is on the screen at that time: a number, or null when it is not seen */
function play(flow, { float: at = () => 1, pictures = () => null } = {}) {
  const w = { t: 0, keys: [], log: [], values: {}, reads: [] };
  const quiet = async () => {};
  const runner = new FlowRunner({
    eyes: {
      front: async () => ({ process: 'game', x: 0, y: 0, w: 800, h: 600 }), cursor: async () => ({ x: 0, y: 0 }), at: async () => ({ process: 'game' }),
      read: async ({ sensors }) => { w.t += 10; w.reads.push(w.t); return Object.fromEntries(sensors.map((s) => { const v = at(w.t); return [s.name, { value: v ?? 0, seen: v !== null }]; })); },
      find: async (q) => { w.t += 10; const spot = pictures(w.t, q); return { met: !!spot, spot, scores: [spot ? 0.99 : 0.2] }; }
    },
    hands: { start: quiet, move: quiet, wheel: quiet, release: quiet, stop: quiet, moveTo: quiet, button: async (c, d) => { if (d) w.keys.push([w.t, 'click']); }, key: async (c, down) => { if (down) w.keys.push([w.t, c]); } },
    sleep: async (ms) => { w.t += ms; await null; }, now: () => w.t, random: () => 0.5,
    onLog: (l) => w.log.push(l), onChange: (s) => { if (s.values) w.values = s.values; }
  });
  w.runner = runner;
  return runner.run(flow).then((result) => ({ ...w, result, t: w.t, texts: w.log.map((l) => l.text) }));
}

test('a check can ask for several looks in a row, so that a flicker does not count', async () => {
  // Away for 0.15 s again and again, and really gone after 5 s
  const at = (t) => (t > 5000 || t % 1000 < 150 ? null : 1);
  const wait = (sure, type = 'IF') => flowOf([type === 'IF' ? IFV('seen(float) = 0', [KEY('A')], [], { waitMs: 9000, sure })
    : { type: 'SELECT', waitMs: 9000, cases: [{ type: 'CASE', conditions: [{ formula: 'seen(float) = 0' }], sure, then: [KEY('A')] }] }]);
  for (const type of ['IF', 'SELECT']) {
    const fooled = await play(wait(1, type), { float: at });
    assert.ok(fooled.keys[0][0] < 3000, `${type}: one look is fooled by a flicker, at ${fooled.keys[0][0]}`);
    const sure = await play(wait(7, type), { float: at });
    assert.ok(sure.keys[0][0] > 5000 && sure.keys[0][0] < 6000, `${type}: pressed at ${sure.keys[0][0]}`);
    assert.match(sure.texts.join('\n'), /7 times in a row, \d+ times not long enough/, 'says how often it was not fooled');
  }
});

test('without waiting, a check that fails on the way is a no', async () => {
  const at = (t) => (t < 100 ? null : 1);
  const flow = (sure) => flowOf([IFV('seen(float) = 0', [KEY('A')], [KEY('B')], { sure })]);
  const code = async (key) => (await play(flowOf([KEY(key)]))).keys[0][1];
  assert.equal((await play(flow(1), { float: at })).keys[0][1], await code('A'));
  const sure = await play(flow(4), { float: at });
  assert.equal(sure.keys[0][1], await code('B'));
  assert.match(sure.texts.join('\n'), /No \(.*1 times not long enough/);
});

test('flows from before look once, as they always did', () => {
  const flow = normalizeFlow({ blocks: [IFV('1'), { type: 'SELECT', cases: [{ type: 'CASE', conditions: [] }] }, { type: 'REPEAT', count: 3 }] });
  assert.equal(flow.blocks[0].sure, 1);
  assert.equal(flow.blocks[1].cases[0].sure, 1);
  assert.equal(flow.blocks[2].until, false);
  assert.equal(normalizeFlow({ blocks: [IFV('1', [], [], { sure: 999 })] }).blocks[0].sure, 20);
  assert.deepEqual(flow.functions, []);
});

test('a loop can go on until something is there', async () => {
  const flow = flowOf([{ type: 'REPEAT', until: 'count >= 4', body: [SET('count', 'count + 1')] }, KEY('A')]);
  assert.equal(flow.blocks[0].until, true);
  assert.deepEqual(flow.blocks[0].conditions.map((c) => c.formula), ['count >= 4']);
  const done = await play(flow);
  assert.equal(done.values.count, 4);
  assert.equal(done.keys.length, 1);
  assert.match(done.texts.join('\n'), /Loop 1 is done after round 4/);
  // The time limit is still one
  const late = await play(flowOf([{ type: 'REPEAT', until: 'count < 0', maxMs: 2000, body: [SET('count', 'count + 1'), { type: 'WAIT', ms: 100 }] }]));
  assert.ok(late.result.ok && late.t < 3000, `${late.t}`);
  // In a round that has to be true for a while
  const sure = await play(flowOf([{ type: 'REPEAT', until: true, sure: 5, conditions: [{ formula: 'seen(float) = 0' }], body: [{ type: 'WAIT', ms: 50 }] }]), { float: (t) => (t > 3000 || t % 500 < 100 ? null : 1) });
  assert.ok(sure.t > 3000 && sure.t < 4000, `${sure.t}`);
  assert.deepEqual(problemsOf(flowOf([{ type: 'REPEAT', until: true, body: [KEY('A')] }])), ['Say when this loop is done.']);
});

test('what a loop waited for can be clicked afterwards, and its pictures are kept', async () => {
  const flow = flowOf([
    { type: 'REPEAT', until: true, conditions: conditionsFromPictures([{ ...look(7), x: 0, y: 0 }]), body: [{ type: 'SCROLL', amount: -1 }] },
    { type: 'CLICK', place: { kind: 'found' } }
  ]);
  assert.deepEqual(picturesOf(flow), [look(7).id]);
  assert.equal(sourceOf(flow, flow.blocks[1].id).id, flow.blocks[0].id);
  assert.deepEqual(problemsOf(flow), []);
  const done = await play(flow, { pictures: (t) => (t > 1000 ? { x: 10, y: 10, w: 20, h: 20 } : null) });
  assert.deepEqual(done.keys.map(([, what]) => what), ['click']);
});

test('a block that is switched off is not done, and neither is anything in it', async () => {
  const flow = flowOf([
    { ...KEY('A'), off: true }, IFV('1', [KEY('B')], [], { off: true }), { type: 'KEY', key: 'no such key', off: true },
    { type: 'SELECT', waitMs: 0, cases: [{ type: 'CASE', conditions: [{ formula: '1' }], then: [KEY('C')], off: true }, { type: 'CASE', conditions: [{ formula: '1' }], then: [KEY('D')] }] }
  ]);
  assert.deepEqual(problemsOf(flow), [], 'what is off does not have to be right');
  const done = await play(flow);
  const want = (await play(flowOf([KEY('D')]))).keys[0][1];
  assert.deepEqual(done.keys.map(([, k]) => k), [want]);
  assert.equal(normalizeFlow(JSON.parse(JSON.stringify(flow))).blocks[0].off, true, 'is saved');
  assert.ok(!('off' in normalizeFlow({ blocks: [KEY('A')] }).blocks[0]));
  const back = updateBlock(flow, flow.blocks[0].id, { off: false });
  assert.equal((await play(back)).keys.length, 2);
  // A leave that is off does not leave
  const loop = flowOf([{ type: 'REPEAT', forever: true, body: [{ type: 'BREAK', off: true }] }, KEY('A')]);
  assert.equal(notesOf(loop).size, 1);
});

test('the next round leaves out the rest of this one', async () => {
  const body = [SET('n', 'n + 1'), IFV('n = 2', [{ type: 'NEXT' }]), SET('sum', 'sum + n')];
  const done = await play(flowOf([{ type: 'REPEAT', count: 4, body }]));
  assert.equal(done.values.sum, 1 + 3 + 4);
  // Of the loop further out
  const outer = await play(flowOf([{ type: 'REPEAT', count: 3, body: [{ type: 'REPEAT', count: 5, body: [SET('n', 'n + 1'), { type: 'NEXT', levels: 2 }] }, SET('never', 'never + 1')] }]));
  assert.equal(outer.values.n, 3);
  assert.equal(outer.values.never, undefined);
  // The condition of a loop is still asked, and a loop of nothing else does not use all of the processor
  const until = await play(flowOf([{ type: 'REPEAT', until: 'n >= 3', body: [SET('n', 'n + 1'), { type: 'NEXT' }] }]));
  assert.equal(until.values.n, 3);
  assert.ok(until.t >= 150, `${until.t}`);
  // Of the whole flow
  const whole = flowOf([SET('n', 'n + 1'), { type: 'NEXT' }, KEY('A')], { loopMode: 'count', targetLoops: 3 });
  assert.deepEqual(problemsOf(whole), []);
  const all = await play(whole);
  assert.deepEqual([all.values.n, all.keys.length], [3, 0]);
  assert.deepEqual(problemsOf({ ...whole, loopMode: 'once' }), ['There is no loop here. Move this into a loop.']);
});

test('a function is written once and done from several places', async () => {
  const flow = flowOf([CALL('press twice'), SET('n', 'n + 10'), { type: 'REPEAT', count: 2, body: [CALL('press twice')] }], {
    functions: [{ name: 'press twice', blocks: [KEY('A'), SET('n', 'n + 1'), KEY('A')] }]
  });
  assert.equal(flow.blocks[0].functionId, flow.functions[0].id, 'an AI may use the name');
  assert.deepEqual(problemsOf(flow), []);
  const done = await play(flow);
  assert.equal(done.keys.length, 6);
  assert.equal(done.values.n, 13, 'values are the same everywhere');
  assert.equal(callCounts(flow).get(flow.functions[0].id), 2);
  assert.match(done.texts.join('\n'), /Function "press twice"/);
  const again = normalizeFlow(JSON.parse(JSON.stringify(flow)));
  assert.deepEqual(again, flow, 'saved and loaded it is the same');
});

test('leaving a function goes on after it, and loops around it go on', async () => {
  const fn = { name: 'f', blocks: [SET('a', 'a + 1'), IFV('a >= 2', [{ type: 'BREAK' }]), SET('b', 'b + 1')] };
  const flow = flowOf([{ type: 'REPEAT', count: 3, body: [CALL('f'), SET('c', 'c + 1')] }], { functions: [fn] });
  assert.deepEqual(problemsOf(flow), []);
  const done = await play(flow);
  assert.deepEqual([done.values.a, done.values.b, done.values.c], [3, 1, 3]);
  // A loop in a function, left together with the function
  const deep = flowOf([CALL('g'), SET('after', '1')], { functions: [{ name: 'g', blocks: [{ type: 'REPEAT', forever: true, body: [SET('x', 'x + 1'), IFV('x >= 3', [{ type: 'BREAK', levels: 2 }])] }, SET('never', '1')] }] });
  const inner = findBlock(deep, deep.functions[0].blocks[0].body[1].then[0].id);
  assert.deepEqual(leavable(deep, inner.block.id).map((l) => l.type || l.name), ['REPEAT', 'g']);
  const left = await play(deep);
  assert.deepEqual([left.values.x, left.values.after, left.values.never], [3, 1, undefined]);
  // The time limit of a loop around the call works inside of the function
  const late = await play(flowOf([{ type: 'REPEAT', forever: true, maxMs: 1000, body: [CALL('h')] }, KEY('A')], { functions: [{ name: 'h', blocks: [{ type: 'WAIT', ms: 60000 }] }] }));
  assert.ok(late.keys.length === 1 && late.t < 2000, `${late.t}`);
});

test('functions that cannot work are found before the run', async () => {
  const of = (functions, blocks = [CALL('a')]) => flowOf(blocks, { functions });
  assert.deepEqual(problemsOf(of([], [CALL('x')])), ['Choose a function.']);
  assert.deepEqual(problemsOf(of([{ name: 'a', blocks: [] }])), ['The function "a" has no blocks yet.']);
  assert.match(problemsOf(of([{ name: 'a', blocks: [CALL('b')] }, { name: 'b', blocks: [IFV('1', [CALL('a')])] }])).join(), /"a" calls itself.*"b" calls itself/);
  assert.match((await play(of([{ name: 'a', blocks: [CALL('a')] }]))).result.text, /calls itself/, 'also when somebody runs it all the same');
  // Nobody calls it, so nothing is wrong yet
  assert.deepEqual(problemsOf(of([{ name: 'a', blocks: [KEY('no such key')] }], [KEY('A')])), []);
  assert.deepEqual(problemsOf(of([{ name: 'a', blocks: [KEY('no such key')] }])), ['Choose a key.']);
  const two = normalizeFlow({ functions: [{ name: 'a' }, { name: 'a' }, { name: ' ' }] });
  assert.deepEqual(two.functions.map((f) => f.name), ['a', 'a 2', 'Function']);
  assert.equal(new Set(two.functions.map((f) => f.id)).size, 3);
});

test('blocks can be moved into a function and out of it', () => {
  let { flow, fn } = addFunction(flowOf([KEY('A'), { type: 'REPEAT', count: 2, body: [KEY('B')] }]));
  const [a, loop] = flow.blocks;
  flow = moveBlock(flow, loop.id, { parentId: fn.id, branch: 'blocks', index: 0 });
  flow = moveBlock(flow, a.id, { parentId: fn.id, branch: 'blocks', index: 0 });
  assert.deepEqual(flow.functions[0].blocks.map((b) => b.type), ['KEY', 'REPEAT']);
  assert.equal(flow.blocks.length, 0);
  flow = moveBlock(flow, a.id, { parentId: fn.id, branch: 'blocks', index: 2 });
  assert.deepEqual(flow.functions[0].blocks.map((b) => b.type), ['REPEAT', 'KEY'], 'within the same list');
  flow = duplicateBlock(flow, a.id);
  assert.equal(flow.functions[0].blocks.length, 3);
  assert.equal(countBlocks(flow), 4);
  flow = moveBlock(flow, flow.functions[0].blocks[2].id, { parentId: loop.id, branch: 'body', index: 0 });
  flow = moveBlock(flow, loop.id, {});
  assert.deepEqual(flow.blocks.map((b) => b.type), ['REPEAT']);
  assert.equal(flow.blocks[0].body.length, 2);
  flow = insertBlocks(flow, [createBlock('WAIT')], { parentId: fn.id, branch: 'blocks', index: 0 });
  assert.deepEqual(flow.functions[0].blocks.map((b) => b.type), ['WAIT', 'KEY']);
  assert.equal(removeFunction(flow, fn.id).functions.length, 0);
  assert.equal(moveBlock(flow, loop.id, { parentId: 'nowhere' }), flow);
});

test('what a flow counts is the result of a run', async () => {
  const { counterNames } = await import('../src/services/flowModel.js');
  const flow = flowOf([SET('caught', 'caught + 1'), SET('missed', '1+missed'), SET('start', 'time'), SET('wait', 'start + 3'), { ...SET('off', 'off + 1'), off: true }, CALL('f')], { functions: [{ name: 'f', blocks: [SET('deep', 'deep + 2')] }] });
  assert.deepEqual(counterNames(flow), ['caught', 'missed', 'deep']);
  const { runHistory, sumUp } = await import('../src/services/runHistory.js');
  runHistory.add({ flowId: 'a', startedAt: 1000, endedAt: 61000, counts: { caught: 4, missed: 1 } });
  runHistory.add({ flowId: 'b', startedAt: 2000, endedAt: 3000, counts: {} });
  runHistory.add({ flowId: 'a', startedAt: 100000, endedAt: 130000, counts: { caught: 2 } });
  assert.deepEqual(runHistory.of('a').map((r) => r.startedAt), [100000, 1000], 'newest first');
  assert.deepEqual(sumUp(runHistory.of('a')), { runs: 2, ms: 90000, counts: { caught: 6, missed: 1 } });
  runHistory.clear('a');
  assert.deepEqual([runHistory.of('a').length, runHistory.of('b').length], [0, 1]);
});

test('the block for saving pictures says why, and the flow goes on at once', async () => {
  const said = [];
  const flow = flowOf([SET('n', '3'), { type: 'CLIP', text: 'missed after {n} fish' }, KEY('A')]);
  assert.deepEqual(problemsOf(flow), []);
  const quiet = async () => {};
  const keys = [];
  const runner = new FlowRunner({
    eyes: { front: async () => ({ process: 'game', x: 0, y: 0, w: 8, h: 6 }) }, onClip: (why) => { said.push(why); return new Promise(() => {}); },
    hands: { start: quiet, release: quiet, stop: quiet, key: async (c, down) => { if (down) keys.push(c); } }
  });
  assert.equal((await runner.run(flow)).ok, true);
  assert.deepEqual([said, keys.length], [['missed after 3 fish'], 1]);
});
