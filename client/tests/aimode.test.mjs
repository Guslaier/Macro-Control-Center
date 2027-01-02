// An AI can ask for the real mouse, bring the window to the front, and is told when the background has no effect.
// Without the app, its windows or anything that presses keys.
import test from 'node:test';
import assert from 'node:assert/strict';

// The app waits up to 45 seconds for a slow run. That must not keep this file open when all is done.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...rest) => {
  const timer = realTimeout(run, ms, ...rest);
  return ms > 20000 ? timer.unref() : timer;
};

const calls = [];
let isBroughtBack = true;
const ok = (result) => ({ ok: true, result });
const flow = new Proxy({
  toFront: async ({ process }) => { calls.push(`to front ${process}`); return ok({ isFront: isBroughtBack }); },
  front: async () => ok({ process: 'game', x: 0, y: 0, w: 800, h: 600 }),
  recStart: async () => ok({ id: null }),
  watch: async () => ok({ image: 'AAAA' }),
  cursor: async () => ok({ x: 5, y: 5 }),
  at: async () => ok({ process: 'game', front: 'game' })
}, { get: (target, name) => target[name] || (async () => ok({})) });
globalThis.window = { electronAPI: { flow }, addEventListener() {}, removeEventListener() {} };

const { createAiTools, aiWindow } = await import('../src/services/aiTools.js');
const { normalizeFlow } = await import('../src/services/flowModel.js');
const { serialManager } = await import('../src/services/serialManager.js');
const { ignoresBackground } = await import('../src/services/inputMode.js');
serialManager.useMode = async () => {};
serialManager.whenReady = async () => true;
let settings = 'window';
Object.defineProperty(serialManager, 'settingsMode', { get: () => settings });

const asked = [];
let answer = (q) => ({ mode: q.mode });
const tools = createAiTools({
  getApp: () => ({ store: { latest: () => saved, flush() {}, flows: [] }, profiles: [], isBusy: () => false, wantedMode: settings }),
  askRun: async (q) => { asked.push(q); return answer(q); }
});
const steps = [{ type: 'WAIT', ms: 30 }];
let saved = null; // the flow that run_flow finds
const act = async (args = {}) => {
  asked.length = 0;
  const r = await tools.call('act', { steps, ...args });
  return { isError: r.isError, text: r.content[0].text, ...(r.isError ? {} : JSON.parse(r.content[0].text)) };
};

test('without a wish the way of Settings is used, and the answer says what to do when nothing happened', async () => {
  aiWindow.set('game');
  const { mode, advice } = await act();
  assert.equal(asked[0].mode, 'window');
  assert.ok(!asked[0].wanted);
  assert.equal(mode, 'window');
  assert.match(advice, /mode "pc"/);
});

test('the AI can ask for the real mouse, and the user has the last word', async () => {
  const real = await act({ mode: 'pc' });
  assert.deepEqual([asked[0].mode, asked[0].wanted, real.mode, real.advice], ['pc', 'pc', 'pc', undefined]);
  answer = () => ({ mode: 'window' });
  assert.equal((await act({ mode: 'pc' })).mode, 'window');
  answer = () => null;
  assert.ok((await act({ mode: 'pc' })).isError);
  answer = (q) => ({ mode: q.mode });
});

test('an unknown way of pressing is refused without asking', async () => {
  const r = await act({ mode: 'mouse' });
  assert.ok(r.isError);
  assert.match(r.text, /window, pc, board/);
  assert.equal(asked.length, 0);
});

test('a game that is known to ignore the background gets the real mouse proposed', async () => {
  assert.ok(ignoresBackground('RobloxPlayerBeta.exe'));
  assert.ok(!ignoresBackground('javaw') && !ignoresBackground(''));
  aiWindow.set('robloxplayerbeta');
  await act();
  assert.equal(asked[0].wanted, 'pc');
  await act({ mode: 'window' });
  assert.equal(asked[0].wanted, 'window', 'an open wish counts more');
  settings = 'board';
  await act();
  assert.ok(!asked[0].wanted && asked[0].mode === 'board', 'the board is real already');
  settings = 'window';
  assert.match((await tools.call('status', {})).content[0].text, /"advice":.*pc/);
  aiWindow.set('game');
  assert.doesNotMatch((await tools.call('status', {})).content[0].text, /advice/);
});

test('"focus" brings the window to the front, and presses and asks nothing', async () => {
  asked.length = 0;
  calls.length = 0;
  assert.deepEqual(JSON.parse((await tools.call('focus', {})).content[0].text), { isInFront: true });
  isBroughtBack = false;
  assert.match((await tools.call('focus', {})).content[0].text, /click on the window/);
  assert.deepEqual(calls, ['to front game', 'to front game']);
  assert.equal(asked.length, 0);
  aiWindow.setMuMu();
  assert.match((await tools.call('focus', {})).content[0].text, /Not needed/);
  assert.equal((await act({ mode: 'pc' })).isError, undefined);
  assert.ok(!asked[0].wanted, 'MuMu has only one way');
});

test('a flow made for the real mouse is not quietly run in the background', async () => {
  aiWindow.set('game');
  const runs = async (mode) => {
    saved = normalizeFlow({ id: 'f1', name: 'Waits', process: 'game', mode, blocks: [{ type: 'WAIT', ms: 30 }] });
    asked.length = 0;
    await tools.call('run_flow', { id: 'f1', seconds: 5 });
    return [asked[0].mode, asked[0].wanted];
  };
  assert.deepEqual(await runs('pc'), ['pc', 'pc']);
  assert.deepEqual(await runs('window'), ['window', ''], 'what the user allowed for an hour counts for these');
  assert.deepEqual(await runs(''), ['window', '']);
});
