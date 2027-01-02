// A test run of an AI with the real mouse: the game comes back to the front, and its time only counts
// while it really runs. Without the app, its windows or anything that presses keys.
import test from 'node:test';
import assert from 'node:assert/strict';

// A clock that is twenty times as fast, because a run takes at least 5 seconds
const SPEED = 20;
const BUSY_PC = 20000; // room for a PC that is busy: one second in real time. The lower limits are what these tests are about.
const realNow = Date.now;
const origin = realNow();
Date.now = () => origin + (realNow() - origin) * SPEED;

// Only long waits are made shorter with the clock, the short ones of a run stay as they are
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...rest) => realTimeout(run, ms > 20000 ? ms / SPEED : ms, ...rest);

const calls = [];
let inFront = 'app';
let isBroughtBack = true;
const looks = [];
let answerAfter = 0; // how long the user takes to answer
const ok = (result) => ({ ok: true, result });
const flow = new Proxy({
  toFront: async ({ process }) => { calls.push(`to front ${process}`); if (isBroughtBack) inFront = process; return ok({ isFront: isBroughtBack }); },
  front: async () => ok(inFront === 'game' ? { process: 'game', x: 0, y: 0, w: 800, h: 600 } : { process: inFront, x: 0, y: 0, w: 0, h: 0 }),
  watch: async (query) => { looks.push(query); return ok({ w: 800, h: 600, image: 'data:image/jpeg;base64,AAAA', values: {} }); },
  recStart: async () => ok({ id: null }),
  cursor: async () => ok({ x: 5, y: 5 }),
  at: async () => ok({ process: 'game', front: 'game' })
}, { get: (target, name) => target[name] || (async () => ok({})) });
globalThis.window = { electronAPI: { flow }, addEventListener() {}, removeEventListener() {} };

const { createAiTools, aiWindow } = await import('../src/services/aiTools.js');
const { normalizeFlow } = await import('../src/services/flowModel.js');
const { serialManager } = await import('../src/services/serialManager.js');
serialManager.useMode = async (mode) => { calls.push(`mode ${mode}`); };
serialManager.whenReady = async () => true;
serialManager.startLive = async () => ({ ok: true });
serialManager.live = async (...args) => { calls.push(args.join(' ')); return { ok: true }; };

const saved = normalizeFlow({ id: 'f1', name: 'Waits', process: 'game', mode: 'pc', blocks: [{ type: 'WAIT', ms: 60000 }] });
const tools = createAiTools({
  getApp: () => ({ store: { latest: () => saved, flush() {}, flows: [saved] }, profiles: [], isBusy: () => false, wantedMode: 'board' }),
  askRun: async ({ mode }) => { if (answerAfter) await new Promise((r) => realTimeout(r, answerAfter / SPEED)); inFront = 'app'; return { mode }; }
});
aiWindow.set('game');
const run = async (args) => {
  calls.length = 0;
  const startedAt = Date.now();
  const answer = await tools.call('run_flow', { id: 'f1', wait: 45, ...args });
  assert.ok(!answer.isError, answer.content[0].text);
  return { ...JSON.parse(answer.content[0].text), took: Date.now() - startedAt };
};

test('after the answer the game is in front again, before anything is pressed', async () => {
  isBroughtBack = true;
  const { ended, took } = await run({ seconds: 5 });
  assert.deepEqual(calls.slice(0, 2), ['mode pc', 'to front game']);
  assert.match(ended, /time for this test/);
  assert.ok(took >= 4500 && took < 5000 + BUSY_PC, `${took} ms`);
});

test('the time does not count while the game is not in front', async () => {
  isBroughtBack = false;
  setTimeout(() => { inFront = 'game'; }, 3000 / SPEED);
  const { ended, took, secondsWaitedForTheWindow: waited } = await run({ seconds: 5 });
  assert.match(ended, /time for this test/);
  assert.ok(waited >= 1, `it says so: ${waited}`);
  const counted = took - waited * 1000; // on a busy PC the run begins late, and then it waits for less than these 3 s
  assert.ok(counted >= 4400 && counted < 5600 + BUSY_PC, `${took} ms, of which it waited ${waited} s`);
});

test('a slow answer is announced in time, and can be fetched afterwards', async () => {
  inFront = 'game';
  const first = await tools.call('run_flow', { id: 'f1', seconds: 60, dry: true, wait: 45 });
  assert.match(first.content[0].text, /still running/);
  assert.match(first.content[0].text, /run_result/);
  assert.match((await tools.call('run_flow', { id: 'f1', dry: true })).content[0].text, /still going on/);
  const second = await tools.call('run_result', { wait: 45 });
  assert.match(JSON.parse(second.content[0].text).ended, /time for this test/);
  assert.equal((await tools.call('run_result', {})).isError, true, 'it is told once');
});

test('without pressing anything, no window is moved', async () => {
  inFront = 'game';
  await run({ seconds: 5, dry: true });
  assert.ok(!calls.some((c) => c.startsWith('to front')), calls.join());
});

const told = (answer) => JSON.parse(answer.content[0].text);

test('a run goes on while the AI looks at it, again and again', async () => {
  inFront = 'game';
  looks.length = 0;
  const startedAt = Date.now();
  const first = await tools.call('run_flow', { id: 'f1', seconds: 40, dry: true });
  const took = Date.now() - startedAt;
  assert.ok(took >= 10000 && took < 10000 + BUSY_PC, `a picture after 10 seconds: ${took} ms`);
  assert.equal(first.content[1].type, 'image');
  const { status, flow: name, at, secondsSoFar, secondsLeft, log } = told(first);
  assert.match(status, /still running/);
  assert.equal(name, 'Waits');
  assert.match(at, /^WAIT /, 'where it is');
  assert.ok(secondsSoFar >= 10 && secondsLeft > 0 && secondsLeft <= 30, `${secondsSoFar} and ${secondsLeft}`);
  assert.ok(log.length);

  const area = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
  const second = told(await tools.call('run_result', { wait: 2, region: area, width: 400 }));
  assert.match(second.status, /still running/);
  assert.ok(second.secondsLeft < secondsLeft);
  assert.deepEqual([looks.at(-1).region, looks.at(-1).width], [area, 400]);

  const look = told(await tools.call('look', {}));
  assert.equal(look.running.flow, 'Waits', 'a look says what is running');
  assert.match(told(await tools.call('run_result', { wait: 45 })).ended, /time for this test/);
  assert.equal(told(await tools.call('look', {})).running, undefined);
});

test('the AI can stop a run that goes wrong, and is told at once what it came to', async () => {
  inFront = 'game';
  assert.match(told(await tools.call('run_flow', { id: 'f1', seconds: 60, dry: true, wait: 1 })).status, /still running/);
  const startedAt = Date.now();
  const result = told(await tools.call('stop', {}));
  assert.match(result.ended, /The AI stopped it/);
  assert.ok(Date.now() - startedAt < BUSY_PC);
  assert.equal((await tools.call('run_result', {})).isError, true, 'nothing is left to fetch');
  assert.match((await tools.call('stop', {})).content[0].text, /No test of yours/);
});

test('the time in which the user is asked does not count, and a run that waits says so', async () => {
  isBroughtBack = false;
  answerAfter = 20000;
  try {
    const startedAt = Date.now();
    const first = told(await tools.call('run_flow', { id: 'f1', seconds: 30, wait: 5 }));
    assert.ok(Date.now() - startedAt >= 25000, 'five seconds after it was allowed');
    assert.match(first.isWaiting, /not in front/);
    assert.match(told(await tools.call('stop', {})).ended, /The AI stopped it/);
  } finally {
    answerAfter = 0;
    isBroughtBack = true;
  }
});
