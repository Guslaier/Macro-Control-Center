// Macros with mouse steps: what is saved, what is checked, and what the app does step by step
import test from 'node:test';
import assert from 'node:assert/strict';

const { analyzeProfile, estimateLoopMs, normalizeProfile, normalizeStep, usesMouse } = await import('../src/services/macroModel.js');
const { MacroRunner } = await import('../src/services/macroRunner.js');
const { FlowRunner } = await import('../src/services/flowRunner.js');
const { analyzeFlow, createBlock, normalizeFlow } = await import('../src/services/flowModel.js');
const { heldRail } = await import('../src/services/heldRail.js');
const { SerialManager } = await import('../src/services/serialManager.js');
const { getKeysByCategory, mouseButtonOf, resolveKey } = await import('../src/services/keyCatalog.js');

const LIVE = { fw: '2.2.0', rx: 8192, maxSteps: 128, live: true };
const step = (action, more = {}) => normalizeStep({ action, duration: 40, jitter: 0, ...more });
const tap = (key = 'MOUSE_LEFT') => step('TAP', { key });
const macro = (steps, more = {}) => normalizeProfile({ name: 'M', loopMode: 'once', steps, ...more });

/** A pretend PC: a clock that jumps, and a mouse that can be put anywhere */
function world({ place = {}, onSleep, eyes = {} } = {}) {
  const w = { t: 0, place, did: [], modes: [], shown: [] };
  const act = (...entry) => w.did.push(entry.join(' '));
  const hands = {
    isDry: false,
    start: async () => act('start'),
    key: async (code, down) => act('key', code, down ? 'down' : 'up'),
    button: async (code, down) => act('button', code, down ? 'down' : 'up'),
    wheel: async (n) => act('wheel', n),
    moveTo: async (x, y) => act('at', x, y),
    passBy: async () => {},
    release: async () => act('release'),
    stop: async () => act('stop')
  };
  w.parts = {
    eyes: { place: async () => w.place, cursor: async () => ({ x: 5, y: 5 }), ...eyes },
    hands,
    sleep: async (ms) => { w.t += ms; onSleep?.(w); await null; },
    now: () => w.t,
    random: () => 0.5,
    onChange: (s) => { w.modes.push(s.mode); w.shown.push([s.round, s.step]); }
  };
  w.runner = new MacroRunner(w.parts);
  return w;
}

test('saved macros without a mouse stay exactly as they were', () => {
  const old = { id: 's', action: 'TAP', key: 'A', duration: 50, jitter: 5, note: 'x' };
  assert.deepEqual(normalizeStep(old), old);
  assert.equal(usesMouse(macro([old, { action: 'DELAY' }])), false);
  assert.ok(analyzeProfile(macro([old]), LIVE).bytes > 0);
});

test('mouse steps are cleaned up like all others', () => {
  assert.equal(step('SCROLL', { amount: 999 }).amount, 50);
  assert.equal(step('SCROLL', { amount: 0 }).amount, -3);
  assert.equal(step('SCROLL').amount, -3);
  assert.deepEqual([step('MOVE').x, step('MOVE', { x: '12.6', y: 'abc' }).x, step('MOVE', { x: 1, y: 'abc' }).y], [null, 13, null]);
  assert.equal('x' in step('TAP', { x: 5 }), false);
  assert.deepEqual(['MOUSE_LEFT', 'MOUSE_RIGHT', 'MOUSE_MIDDLE', 'A'].map((k) => mouseButtonOf(resolveKey(k).code)), [1, 2, 4, 0]);
  const keys = getKeysByCategory().flatMap((g) => g.items);
  assert.equal(new Set(keys.map((k) => k.code)).size, keys.length);
  for (const one of [tap(), step('DOWN', { key: 'MOUSE_RIGHT' }), step('SCROLL'), step('MOVE')]) assert.equal(usesMouse(macro([one])), true);
  assert.ok(estimateLoopMs(macro([step('MOVE', { x: 1, y: 1 }), step('SCROLL')])) > 200);
});

test('problems are found before anything is clicked', () => {
  const errors = (steps, limits = LIVE, mode = 'board') => analyzeProfile(macro(steps), limits, mode).errors;
  assert.deepEqual(errors([tap(), step('MOVE', { x: -5, y: 0 }), step('SCROLL')]), []);
  assert.match(errors([tap(), step('MOVE')])[0], /Step 2: choose the spot/);
  assert.match(errors([tap()], { ...LIVE, fw: '2.1.0', live: false })[0], /2\.2\.0/);
  assert.deepEqual(errors([tap()], undefined), []); // no board yet: nothing is known about it
  assert.match(errors([step('MOVE', { x: 1, y: 1 })], LIVE, 'mumu')[0], /MuMu/);
  assert.match(errors([tap('MOUSE_RIGHT')], LIVE, 'mumu')[0], /Android/);
  assert.deepEqual(errors([tap()], LIVE, 'mumu'), []);
  assert.deepEqual(errors(Array.from({ length: 300 }, () => tap())), []); // the limit is about what the board stores
  assert.match(analyzeProfile(macro([step('DOWN', { key: 'MOUSE_LEFT' })]), LIVE).warnings[0], /Left mouse is held/);
  assert.deepEqual(heldRail([step('DOWN', { key: 'MOUSE_LEFT' }), step('MOVE'), step('SCROLL'), step('UP', { key: 'MOUSE_LEFT' })]), ['start', 'mid', 'mid', 'end']);
});

test('a macro with mouse steps is never sent to the board', async () => {
  const board = new SerialManager({ passive: true });
  const sent = [];
  board.isReady = true;
  board.sendRaw = async (packet) => { sent.push(packet); return true; };
  assert.equal((await board.syncProfile(macro([tap('A'), tap()]))).ok, false);
  assert.deepEqual(sent, []);
});

test('plays every kind of step, in order', async () => {
  const w = world();
  const steps = [step('MOVE', { x: 300, y: -40 }), tap(), tap('MOUSE_RIGHT'), step('DOWN', { key: 'MOUSE_LEFT' }), step('UP', { key: 'MOUSE_LEFT' }), step('SCROLL', { amount: -2 }), tap('A')];
  assert.deepEqual(await w.runner.run(macro(steps)), { ok: true, text: 'Finished.' });
  const a = resolveKey('A').code;
  assert.deepEqual(w.did, ['start', 'at 300 -40', 'button 1 down', 'button 1 up', 'button 2 down', 'button 2 up', 'button 1 down', 'button 1 up', 'wheel -1', 'wheel -1', `key ${a} down`, `key ${a} up`, 'stop']);
});

test('loops, counts them, and rests in between like the board', async () => {
  const w = world();
  await w.runner.run(macro([tap()], { loopMode: 'count', targetLoops: 6, microPauseInterval: 2 }));
  assert.equal(w.did.filter((d) => d === 'button 1 down').length, 6);
  assert.ok(w.t > 4000 && w.t < 5000, String(w.t)); // two rests of 2 s, none after the last loop
  assert.deepEqual(w.shown.at(-1), [7, 1]);
});

test('runs longer than any flow, until it is stopped', async () => {
  const w = world({ onSleep: (now) => { if (now.t > 30 * 3600000) now.runner.stop(); } });
  const result = await w.runner.run(macro([step('DELAY', { duration: 60000 })], { loopMode: 'infinite' }));
  assert.deepEqual(result, { ok: true, text: 'Stopped.' });
  assert.equal(w.did.at(-1), 'stop');
});

test('waits while this app is in front, and lets go meanwhile', async () => {
  let leftAt = null;
  const w = world({
    onSleep: (now) => {
      if (leftAt === null && now.did.includes('button 1 down')) { now.place = { isOwn: true }; leftAt = now.t; }
      if (leftAt !== null && now.t > leftAt + 2000) now.place = {};
    }
  });
  const hold = [step('DOWN', { key: 'MOUSE_LEFT' }), step('DELAY', { duration: 500 }), step('UP', { key: 'MOUSE_LEFT' })];
  assert.equal((await w.runner.run(macro(hold))).ok, true);
  assert.deepEqual(w.did, ['start', 'button 1 down', 'release', 'button 1 down', 'button 1 up', 'stop']);
  assert.ok(w.modes.includes('away') && w.t > 2400, String(w.t));
});

test('does not click on its own floating panel, but keys go on', async () => {
  const w = world({ place: { isUnderOwn: true }, onSleep: (now) => { if (now.t > 3000) now.runner.stop(); } });
  await w.runner.run(macro([tap('A'), step('SCROLL'), tap()]));
  assert.deepEqual(w.did.map((d) => d.split(' ')[0]), ['start', 'key', 'key', 'stop']);
  assert.equal(w.modes.at(-1), 'away');
});

test('ends in front of a competitive online game, also when one comes up later', async () => {
  const first = world({ place: { isBlocked: true } });
  const result = await first.runner.run(macro([tap()]));
  assert.equal(result.ok, false);
  assert.match(result.text, /competitive/);
  assert.deepEqual(first.did, ['start', 'stop']);

  const later = world({ onSleep: (now) => { if (now.t > 1000) now.place = { isBlocked: true }; } });
  assert.equal((await later.runner.run(macro([tap()], { loopMode: 'infinite' }))).ok, false);
  assert.ok(later.t < 1300, String(later.t));
  assert.equal(later.did.at(-1), 'stop');
});

test('a pause lets go, and a stop works at once', async () => {
  const w = world({ onSleep: (now) => { if (now.t > 300 && now.t < 1000) now.runner.pause(); else now.runner.resume(); if (now.t > 1500) now.runner.stop(); } });
  await w.runner.run(macro([step('DOWN', { key: 'MOUSE_LEFT' }), step('DELAY', { duration: 60000 })]));
  assert.deepEqual(w.did, ['start', 'button 1 down', 'release', 'button 1 down', 'stop']);
  assert.ok(w.modes.includes('pause') && w.t < 1600, String(w.t));
});

test('in a flow, a macro only clicks inside the window of the flow', async () => {
  const mouse = macro([tap(), tap('A')], { id: 'm' });
  const flow = normalizeFlow({ name: 'F', process: 'game', blocks: [createBlock('MACRO', { macroId: 'm' })] });
  const did = async (under) => {
    const w = world({ eyes: { front: async () => ({ process: 'game', x: 0, y: 0, w: 800, h: 600 }), at: async () => ({ process: under }) } });
    const result = await new FlowRunner({ ...w.parts, profiles: [mouse] }).run(flow);
    return [result.ok, w.did.filter((d) => d.startsWith('button')).length];
  };
  assert.deepEqual(await did('game'), [true, 2]);
  assert.deepEqual(await did('other'), [true, 0]);
  assert.deepEqual(analyzeFlow(flow, { profiles: [mouse] }), []);
  assert.match(analyzeFlow(flow, { profiles: [macro([step('MOVE')], { id: 'm' })] })[0].text, /"M": Step 1/);
  const key = normalizeFlow({ name: 'F', process: 'game', blocks: [createBlock('KEY', { key: 'MOUSE_LEFT' })] });
  assert.equal(analyzeFlow(key).length, 1);
});
