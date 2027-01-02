import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const model = await import('../src/services/flowModel.js');
const { FlowRunner } = await import('../src/services/flowRunner.js');
const { SerialManager } = await import('../src/services/serialManager.js');
const { analyzeFlow, conditionsFromPictures, createBlock, findBlock, insertBlocks, moveBlock, duplicateBlock, normalizeFlow, removeBlock, sourceOf, toQuery, updateBlock } = model;

const look = (n) => ({ id: String(n).padStart(16, '0'), dpi: 96, w: 100, h: 30 });
const picture = (n, x = 0, y = 0) => ({ ...look(n), x, y });
const IF = (n, then = [], other = [], more = {}) => ({ ...createBlock('IF', { conditions: conditionsFromPictures([picture(n)]), ...more }), then, else: other });
const click = (place = { kind: 'found' }, more = {}) => createBlock('CLICK', { place, ...more });
const key = (k, action = 'TAP') => createBlock('KEY', { key: k, action, duration: 50 });
const flowOf = (blocks, more = {}) => normalizeFlow({ name: 'Test', process: 'game', blocks, ...more });

// Two screens of different height, side by side. As in Windows, the mouse cannot change screens within
// 6 pixels of a corner of the screen it is on (measured on Windows 11), and it never leaves the screens.
const SCREENS = [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: -1080, y: -499, w: 1080, h: 1920 }];
const inside = (s, x, y) => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h;
function pushMouse({ x, y }, dx, dy) {
  const from = SCREENS.find((s) => inside(s, Math.floor(x), Math.floor(y)));
  const to = SCREENS.find((s) => inside(s, Math.floor(x + dx), Math.floor(y + dy)));
  const isCorner = y < from.y + 6 || y >= from.y + from.h - 6;
  if (to && (to === from || !isCorner)) return { x: x + dx, y: y + dy };
  return { x: Math.max(from.x, Math.min(from.x + from.w - 1, x + dx)), y: Math.max(from.y, Math.min(from.y + from.h - 1, y + dy)) };
}

/** A pretend PC: a clock that jumps, a mouse with Windows' acceleration, and pictures on a screen */
function world({ seen = {}, accel = (d) => d, dry = false, profiles = [] } = {}) {
  const w = { t: 0, front: 'game', under: 'game', cursor: { x: 700.4, y: 500.7 }, seen, did: [], finds: 0, log: [], states: [], at: [] };
  const act = (...entry) => { w.did.push(entry.join(' ')); w.onAct?.(entry); };
  const real = () => ({ x: Math.floor(w.cursor.x), y: Math.floor(w.cursor.y) });
  const eyes = {
    front: async () => ({ process: w.front, x: -1000, y: 0, w: 800, h: 600 }),
    cursor: async () => real(),
    at: async () => ({ process: w.under, front: w.front }),
    find: async (q) => {
      w.finds += 1;
      w.t += 30;
      if (w.front !== 'game') throw Object.assign(new Error('x'), { code: 'NOT_FRONT' });
      w.onFind?.(q);
      const spots = q.rules.map((r) => w.seen[Number(r.looks[0].id)] || null);
      const ok = q.rules.map((r, i) => !!spots[i] !== r.not);
      const met = q.match === 'any' ? ok.some(Boolean) : ok.every(Boolean);
      let spot = met ? spots.find((s, i) => s && !q.rules[i].not) || null : null;
      if (spot && q.at && (Math.abs(spot.x - q.at.x) > q.at.reach || Math.abs(spot.y - q.at.y) > q.at.reach)) return { met: false, spot: null, scores: spots.map(() => 0) };
      if (spot) spot = { w: 100, h: 30, ...spot };
      return { met, spot, scores: spots.map((s) => (s ? 0.98 : 0.3)) };
    }
  };
  const hands = {
    isDry: dry,
    start: async () => act('start'),
    key: async (code, down) => act('key', code, down ? 'down' : 'up'),
    move: async (dx, dy) => {
      const d = Math.hypot(dx, dy);
      const f = accel(d) / d;
      w.cursor = pushMouse(w.cursor, dx * f, dy * f);
      w.moves = (w.moves || 0) + 1;
      w.onMove?.();
    },
    button: async (code, down) => { const { x, y } = real(); w.at.push([x, y]); act('button', code, down ? 'down' : 'up'); },
    wheel: async (n) => act('wheel', n),
    release: async () => act('release'),
    stop: async () => act('stop')
  };
  w.runner = new FlowRunner({
    eyes, hands, profiles,
    sleep: async (ms) => { w.t += ms; w.onSleep?.(); await null; },
    now: () => w.t,
    random: () => 0.5,
    onLog: (l) => w.log.push(l),
    onChange: (s) => w.states.push(s)
  });
  w.run = (flow) => w.runner.run(flow);
  return w;
}
const CLICKED = ['start', 'button 1 down', 'button 1 up', 'stop'];

test('found: clicks its middle. Not found: does the other thing', async () => {
  const flow = flowOf([IF(1, [click()], [key('A')])]);
  const yes = world({ seen: { 1: { x: -300, y: 200 } } });
  assert.deepEqual(await yes.run(flow), { ok: true, text: 'Finished.' });
  assert.deepEqual(yes.did, CLICKED);
  assert.deepEqual(yes.at[0], [-250, 215]);

  const no = world();
  assert.equal((await no.run(flow)).ok, true);
  assert.deepEqual(no.did, ['start', 'key 97 down', 'key 97 up', 'stop'].map((s) => s.replace('97', no.did[1].split(' ')[1])));
});

test('the mouse gets there within 2 pixels, however Windows changes its speed', async () => {
  const curves = {
    plain: (d) => d,
    slow: (d) => d * 0.31,
    fast: (d) => d * 3.4,
    accelerated: (d) => (d < 4 ? d * 0.45 : d < 40 ? d * 1.1 : d * 2.3)
  };
  for (const [name, accel] of Object.entries(curves)) {
    for (const [x, y] of [[-1070, -490], [1800, 1000], [650, 480], [700, 500]]) {
      const w = world({ accel, seen: { 1: { x, y, w: 40, h: 20 } } });
      const result = await w.run(flowOf([IF(1, [click()])]));
      assert.equal(result.ok, true, `${name}: ${result.text}`);
      const [cx, cy] = w.at[0];
      assert.ok(Math.abs(cx - x - 20) <= 2 && Math.abs(cy - y - 10) <= 2, `${name} to ${x},${y}: ${cx},${cy}`);
      assert.ok(w.moves <= 40, `${name}: ${w.moves} moves`);
    }
  }
});

test('the mouse gets around the corners between two screens', async () => {
  // From, to. The first two did not arrive on a real PC
  const trips = [[1919, 1079, -595, -164], [1900, 0, -595, -164], [0, 0, -595, -164], [0, 1079, -500, 1400], [300, 0, -500, 0], [-1000, 1400, 900, 500], [-3, -490, 1000, 10], [-1080, 1420, 1900, 1070]];
  for (const [fx, fy, x, y] of trips) {
    for (const [name, accel] of Object.entries({ plain: (d) => d, accelerated: (d) => (d < 4 ? d * 0.45 : d < 40 ? d * 1.1 : d * 2.3) })) {
      const w = world({ accel, seen: { 1: { x: x - 20, y: y - 10, w: 40, h: 20 } } });
      w.cursor = { x: fx, y: fy };
      const result = await w.run(flowOf([IF(1, [click()])]));
      assert.equal(result.ok, true, `${name} ${fx},${fy} to ${x},${y}: ${result.text}`);
      const [cx, cy] = w.at[0] || [];
      assert.ok(Math.abs(cx - x) <= 1 && Math.abs(cy - y) <= 1, `${name} ${fx},${fy} to ${x},${y}: ${cx},${cy}`);
    }
  }
});

/** The mouse of this PC: it can be put anywhere, and shows its way */
function exactWorld(options, fields = {}) {
  const w = world(options);
  w.trail = [];
  Object.assign(w.runner.hands, {
    showsWay: true,
    moveTo: async (x, y) => {
      if (!SCREENS.some((s) => inside(s, x, y))) throw new Error(`there is no screen at ${x}, ${y}`);
      w.cursor = { x, y };
      w.trail.push([w.t, x, y]);
      w.onMove?.();
    },
    passBy: async (x, y) => {
      if (SCREENS.some((s) => inside(s, x, y))) w.cursor = { x, y };
      w.trail.push([w.t, x, y]);
      w.onMove?.();
    },
    move: async (dx, dy) => { w.cursor = { x: w.cursor.x + dx, y: w.cursor.y + dy }; w.trail.push([w.t, w.cursor.x, w.cursor.y]); }
  }, fields);
  w.onAct = ([what, , way]) => { if (what === 'button' && way === 'down') w.pressedAt ??= w.t; };
  return w;
}

test('games see the mouse of this PC on its way to a click, also when it is there already', async () => {
  const w = exactWorld({ seen: { 1: { x: -300, y: 200 } } });
  assert.equal((await w.run(flowOf([IF(1, [click(), click()])]))).ok, true);
  assert.deepEqual([w.at[0], w.at[2]], [[-250, 215], [-250, 215]]);
  const first = w.trail.slice(0, -4);
  assert.ok(first.length >= 20 && first.length <= 30, String(first.length));
  const jumps = first.slice(1).map(([, x, y], i) => Math.hypot(x - first[i][1], y - first[i][2]));
  assert.ok(Math.max(...jumps) < 60, `largest jump: ${Math.max(...jumps)}`);
  assert.deepEqual(w.trail.slice(-3).map(([, x, y]) => [x, y]), [[-251, 215], [-250, 215], [-250, 215]]);

  const hidden = exactWorld({ seen: { 1: { x: -300, y: 200 } } }, { showsWay: false });
  await hidden.run(flowOf([IF(1, [click()])]));
  assert.deepEqual(hidden.trail.map(([, x, y]) => [x, y]), [[-250, 215]], 'hidden mice go straight there');
});

test('the way of the mouse may lead past places without a screen', async () => {
  for (const [fx, fy, x, y] of [[-3, -490, 1040, 470], [1900, 0, -595, -164], [-1000, 1400, 900, 500]]) {
    const w = exactWorld({ seen: { 1: { x: x - 20, y: y - 10, w: 40, h: 20 } } });
    w.cursor = { x: fx, y: fy };
    const result = await w.run(flowOf([IF(1, [click()])]));
    assert.equal(result.ok, true, `${fx},${fy}: ${result.text}`);
    assert.deepEqual(w.at[0], [x, y]);
  }
});

test('a picture that just appeared gets a moment, and is clicked where it came to rest', async () => {
  const late = exactWorld();
  late.onSleep = () => {
    if (late.t > 2000 && late.t < 2200) late.seen[1] = { x: -300, y: 260 };
    if (late.t >= 2200) late.seen[1] = { x: -300, y: 200 };
  };
  await late.run(flowOf([IF(1, [click()], [], { waitMs: 10000 })]));
  assert.deepEqual(late.at[0], [-250, 215]);
  assert.ok(late.pressedAt >= 2400 && late.pressedAt < 4500, String(late.pressedAt));

  const there = exactWorld({ seen: { 1: { x: -300, y: 200 } } });
  await there.run(flowOf([IF(1, [click()], [], { waitMs: 10000 })]));
  assert.ok(there.pressedAt < 1200, `no wait when it was there from the start: ${there.pressedAt}`);
});

test('stopping on the way to a click: it never clicks', async () => {
  const w = exactWorld({ seen: { 1: { x: -300, y: 200 } } });
  w.onMove = () => { if (w.trail.length === 5) w.runner.stop(); };
  await w.run(flowOf([IF(1, [click()])]));
  assert.deepEqual(w.did, ['start', 'stop']);
  assert.equal(w.trail.length, 5);
});

test('the stop key works with every modifier the board may be holding', () => {
  const { stopVariants } = createRequire(import.meta.url)('../electron/stopKeys.cjs');
  const all = stopVariants('F8');
  assert.equal(all.length, 15);
  for (const key of ['CommandOrControl+F8', 'Alt+F8', 'Shift+F8', 'Super+F8', 'CommandOrControl+Alt+Shift+Super+F8']) assert.ok(all.includes(key), key);
  assert.ok(!stopVariants('F8', ['F6', 'Shift+F8']).includes('Shift+F8'), 'a key that already does something else stays free');
  assert.ok(stopVariants('CommandOrControl+F8').every((v) => v.startsWith('CommandOrControl+') && v !== 'CommandOrControl+F8'));
  assert.deepEqual(stopVariants(null), []);
});

test('a mouse that does not move ends the flow without a click', async () => {
  const w = world({ accel: () => 0, seen: { 1: { x: 0, y: 0 } } });
  const result = await w.run(flowOf([IF(1, [click()])]));
  assert.equal(result.ok, false);
  assert.match(result.text, /did not get to its place/);
  assert.deepEqual(w.did, ['start', 'stop']);
});

test('no click when the picture disappears while the mouse is on its way', async () => {
  const w = world({ seen: { 1: { x: 10, y: 10 } } });
  w.onMove = () => { w.seen = {}; };
  const flow = flowOf([IF(1, [click(), key('A')]), key('B')]);
  await w.run(flow);
  assert.equal(w.at.length, 0);
  assert.equal(w.did.length, 4, 'A is skipped with the click, B after the check still runs');
  assert.ok(w.log.some((l) => /gone, so nothing was clicked/.test(l.text)));
});

test('a picture that moves is followed', async () => {
  const w = world({ seen: { 1: { x: 10, y: 10 } } });
  w.onMove = () => { w.seen = { 1: { x: 10, y: 110 } }; };
  await w.run(flowOf([IF(1, [click()])]));
  assert.deepEqual(w.at[0], [60, 125]);
});

test('no click when another program covers the spot', async () => {
  const w = world({ seen: { 1: { x: 10, y: 10 } } });
  w.under = 'chrome';
  await w.run(flowOf([IF(1, [click()])]));
  assert.deepEqual(w.did, ['start', 'stop']);
  assert.ok(w.log.some((l) => /"chrome" covers/.test(l.text)));
});

test('waiting: until it appears, or until the time is over', async () => {
  const flow = flowOf([IF(1, [], [createBlock('STOP')], { waitMs: 5000 }), click()]);
  const late = world();
  late.onSleep = () => { if (late.t > 2000) late.seen = { 1: { x: 0, y: 0 } }; };
  assert.equal((await late.run(flow)).text, 'Finished.');
  assert.deepEqual(late.did, CLICKED);
  assert.ok(late.t < 4000);

  const never = world();
  const result = await never.run(flow);
  assert.match(result.text, /Stop block/);
  assert.equal(result.ok, true);
  assert.ok(never.t >= 5000 && never.t < 6500, String(never.t));
});

test('it lets go of keys and waits while another window is in front', async () => {
  const w = world();
  const flow = flowOf([key('A', 'DOWN'), createBlock('WAIT', { ms: 2000 }), key('A', 'UP')]);
  w.onSleep = () => { w.front = w.t > 1000 && w.t < 9000 ? 'chrome' : 'game'; };
  await w.run(flow);
  const code = w.did[1].split(' ')[1];
  assert.deepEqual(w.did, ['start', `key ${code} down`, 'release', `key ${code} down`, `key ${code} up`, 'stop']);
  assert.ok(w.t >= 9750, `the wait does not run on meanwhile: ${w.t}`); // it looks 5 times a second
  assert.ok(w.states.some((s) => s.mode === 'away'));
});

test('pause, resume and stop', async () => {
  const w = world();
  w.onSleep = () => {
    if (w.t > 500 && w.t < 600) w.runner.pause();
    if (w.t > 3000) w.runner.resume();
    if (w.t > 5000) w.runner.stop();
  };
  const result = await w.run(flowOf([createBlock('REPEAT', { forever: true })]));
  assert.deepEqual(result, { ok: true, text: 'Stopped.' });
  assert.ok(w.states.some((s) => s.mode === 'pause'));
  assert.ok(w.t < 5200, `stopped at ${w.t}`);
  assert.equal(w.did.at(-1), 'stop');
});

test('stopping in the middle of a click never presses again', async () => {
  const w = world({ seen: { 1: { x: 0, y: 0 } } });
  w.onAct = ([what]) => { if (what === 'button') w.runner.stop(); };
  await w.run(flowOf([IF(1, [click({ kind: 'found' }, { double: true })])]));
  assert.deepEqual(w.did, ['start', 'button 1 down', 'stop']);
});

test('the time limit ends a flow that never finishes', async () => {
  const w = world();
  const result = await w.run(flowOf([IF(1)], { loopMode: 'infinite', maxMinutes: 2 }));
  assert.match(result.text, /time limit of 2 min/);
  assert.ok(w.t >= 120000 && w.t < 121000);
});

test('trying it out presses nothing but tells what it would do', async () => {
  const w = world({ dry: true, seen: { 1: { x: 0, y: 0 } } });
  await w.run(flowOf([IF(1, [click()])]));
  assert.equal(w.moves, undefined);
  assert.ok(w.log.some((l) => /^Click on the found picture \(50, 15\)/.test(l.text)));
});

test('a macro runs inside a flow, and drags and scrolls work', async () => {
  const profiles = [{ id: 'm', name: 'M', steps: [{ action: 'DOWN', key: 'Shift', duration: 5, jitter: 0 }, { action: 'TAP', key: 'A', duration: 50, jitter: 0 }] }];
  const w = world({ profiles });
  await w.run(flowOf([createBlock('MACRO', { macroId: 'm', loops: 2 }), createBlock('SCROLL', { amount: -2 }), createBlock('DRAG', { place: { kind: 'point', point: { x: 0.5, y: 0.5 } }, to: { kind: 'by', dx: 100, dy: 0 } })]));
  const keys = w.did.filter((d) => d.startsWith('key'));
  assert.equal(keys.length, 7, keys.join());
  assert.match(keys.at(-1), /up$/, 'keys that the macro holds are released at its end');
  assert.equal(w.did.filter((d) => d === 'wheel -1').length, 2);
  assert.equal(w.at[1][0] - w.at[0][0], 100);
});

test('errors of the finder and the board end the flow with their message', async () => {
  const w = world();
  w.onFind = () => { throw Object.assign(new Error('The screen scale changed.'), { code: 'OTHER_SIZE' }); };
  assert.deepEqual(await w.run(flowOf([IF(1)])), { ok: false, text: 'The screen scale changed.' });
  assert.equal(w.did.at(-1), 'stop');
});

test('which picture a click belongs to', () => {
  const inner = click();
  const after = click();
  const lonely = click();
  const wait = IF(2);
  const outer = IF(1, [inner, wait, after]);
  const flow = flowOf([lonely, outer]);
  assert.equal(sourceOf(flow, inner.id).id, outer.id);
  assert.equal(sourceOf(flow, after.id).id, wait.id);
  assert.equal(sourceOf(flow, lonely.id), null);
  assert.ok(analyzeFlow(flow).some((p) => p.blockId === lonely.id));
  const other = click();
  assert.equal(sourceOf(flowOf([IF(1, [], [other])]), other.id), null, 'the Otherwise branch has no found picture');
});

test('editing the tree', () => {
  const a = key('A');
  const b = IF(1, [key('B')]);
  const flow = flowOf([a, b]);
  const into = { parentId: b.id, branch: 'else' };
  const moved = moveBlock(flow, a.id, into);
  assert.deepEqual([moved.blocks.length, findBlock(moved, a.id).branch], [1, 'else']);
  assert.equal(moveBlock(flow, b.id, into), flow, 'not into itself');
  assert.deepEqual(moveBlock(flow, a.id, { index: 2 }).blocks.map((x) => x.id), [b.id, a.id]);
  assert.equal(moveBlock(flow, a.id, { index: 1 }), flow);
  const copied = duplicateBlock(flow, b.id);
  assert.notEqual(copied.blocks[2].then[0].id, b.then[0].id);
  assert.equal(removeBlock(copied, b.id).blocks.length, 2);
  let deep = IF(1);
  for (let i = 0; i < model.MAX_DEPTH - 1; i++) deep = IF(1, [deep]);
  const full = flowOf([deep, a]);
  assert.equal(moveBlock(full, deep.id, { parentId: b.id, branch: 'then' }), full);
  assert.equal(updateBlock(flow, a.id, { duration: 99 }).blocks[0].duration, 99);
  assert.equal(insertBlocks(flow, [key('C')], { index: 0 }).blocks.length, 3);
});

test('the second picture is tied to the first, until that changes', () => {
  const conditions = conditionsFromPictures([picture(1, 100, 100), picture(2, 150, 160)]);
  const block = createBlock('IF', { conditions });
  const flow = flowOf([block]);
  const near = (b) => toQuery(flow, b).rules.map((r) => r.near);
  assert.deepEqual(near(block), [null, { dx: 0.5, dy: 0.6 }]);
  assert.deepEqual(near({ ...block, match: 'any' }), [null, null]);
  assert.deepEqual(near({ ...block, conditions: [conditions[1]] }), [null]);
  assert.deepEqual(near({ ...block, conditions: [{ ...conditions[0], not: true }, conditions[1]] }), [null, null]);
});

test('damaged or foreign flow data becomes safe', () => {
  const flow = normalizeFlow({ name: 5, blocks: [null, { type: 'NOPE' }, { type: 'IF', conditions: [{ looks: [{ id: '../../x' }], min: 7 }], then: 'x' }, { type: 'WAIT', ms: 1e12 }, { type: 'KEY', key: {} }] });
  assert.equal(flow.name, 'Unnamed flow');
  assert.deepEqual(flow.blocks.map((b) => b.type), ['IF', 'WAIT', 'KEY']);
  assert.deepEqual(flow.blocks[0].conditions[0].looks, []);
  assert.equal(flow.blocks[0].conditions[0].min, 0.99);
  assert.equal(flow.blocks[1].ms, model.MAX_WAIT_MS);
  assert.deepEqual(normalizeFlow(flow), flow);
  assert.deepEqual(normalizeFlow(JSON.parse(JSON.stringify(flow))), flow);
});

test('live commands: started, answered, refused, and lost with the connection', async () => {
  const m = new SerialManager();
  const sent = [];
  m.sendRaw = async (packet) => { sent.push(packet.trim()); return true; };
  m.isConnected = m.isReady = true;
  assert.match((await m.startLive()).error, /firmware 2.2.0/);
  m.handleIncomingLine('INFO:{"fw":"2.2.0","maxSteps":128,"rx":8192,"live":1}');
  const starting = m.startLive();
  await new Promise((r) => setTimeout(r, 0));
  m.handleIncomingLine('ERR:BLE_NOT_CONNECTED');
  assert.match((await starting).error, /not paired/);
  const again = m.startLive();
  await new Promise((r) => setTimeout(r, 0));
  m.handleIncomingLine('ACK:LIVE_OK');
  assert.deepEqual(await again, { ok: true });
  assert.equal(m.isActive(), true);
  const one = m.live('MOVE', 5, -3);
  const two = m.live('MDOWN', 1);
  assert.deepEqual(sent.slice(-2), ['DO:1 MOVE 5 -3', 'DO:2 MDOWN 1 0']);
  m.handleIncomingLine('FAIL:2 NOT_LIVE');
  m.handleIncomingLine('DONE:1');
  assert.deepEqual([await one, await two], [{ ok: true }, { ok: false, error: 'The board stopped.' }]);
  const lost = m.live('KDOWN', 97);
  m.handleStatus({ connected: false, manual: true });
  assert.equal((await lost).ok, false);
});

// --- Loops ---
const loop = (fields, body) => ({ ...createBlock('REPEAT', fields), body });
const leave = (levels = 1) => createBlock('BREAK', { levels });
const presses = (w) => w.did.filter((d) => /^key \d+ down$/.test(d)).map((d) => String.fromCharCode(d.split(' ')[1])).join('');

test('"Leave loop" leaves the loop it is in, also from inside a check, and goes on after it', async () => {
  const w = world({ seen: { 1: { x: 0, y: 0 } } });
  const result = await w.run(flowOf([loop({ forever: true }, [key('A'), IF(1, [key('B'), leave(), key('X')]), key('X')]), key('C')]));
  assert.deepEqual(result, { ok: true, text: 'Finished.' });
  assert.equal(presses(w), 'abc');
  assert.ok(w.log.some((l) => l.text === 'Left loop 1 in round 1'));
});

test('it waits for its check: the loop runs until the picture is there', async () => {
  const w = world();
  w.onSleep = () => { if (w.t > 900) w.seen[1] = { x: 0, y: 0 }; };
  await w.run(flowOf([loop({ forever: true }, [IF(1, [leave()]), key('A')]), key('C')]));
  assert.match(presses(w), /^a{2,}c$/);
});

test('in loops inside each other it leaves the inner one, or the outer one when that is chosen', async () => {
  const nested = (levels) => flowOf([loop({ count: 2 }, [key('A'), loop({ count: 3 }, [key('B'), leave(levels)]), key('C')]), key('D')]);
  const inner = world();
  await inner.run(nested(1));
  assert.equal(presses(inner), 'abcabcd');
  const outer = world();
  await outer.run(nested(2));
  assert.equal(presses(outer), 'abd');
  assert.ok(outer.log.some((l) => l.text === 'Left loop 1 in round 1'));
});

test('it never leaves the rounds of the flow itself, and a loop that is left at once does not run hot', async () => {
  const w = world();
  await w.run(flowOf([loop({ forever: true }, [leave()]), key('A')], { loopMode: 'count', targetLoops: 3 }));
  assert.equal(presses(w), 'aaa');
  const hot = world();
  hot.onSleep = () => { if (hot.t > 5000) hot.runner.stop(); };
  await hot.run(flowOf([loop({ forever: true }, [loop({ forever: true }, [leave()])])]));
  assert.ok(hot.log.length <= 105, `${hot.log.length} rounds in 5 s`);
});

test('which loop is left stays right when blocks are moved, copied and loaded', () => {
  const { loopLeftBy, loopNumbers, loopsAround } = model;
  let flow = flowOf([loop({ forever: true }, [loop({}, [leave(2)])]), loop({}, [])]);
  const [outer, last] = flow.blocks;
  const [inner] = outer.body;
  const [out] = inner.body;
  assert.deepEqual([...loopNumbers(flow).values()], [1, 2, 3]);
  assert.deepEqual(loopsAround(flow, out.id).map((b) => b.id), [inner.id, outer.id]);
  assert.equal(loopLeftBy(flow, out).id, outer.id);
  const twice = duplicateBlock(flow, outer.id);
  const copy = twice.blocks[1];
  assert.equal(loopLeftBy(twice, copy.body[0].body[0]).id, copy.id); // the copy leaves its own loop
  flow = moveBlock(flow, out.id, { parentId: last.id, branch: 'body' });
  assert.equal(loopLeftBy(flow, findBlock(flow, out.id).block).id, last.id); // only one loop is left around it
  assert.deepEqual(analyzeFlow(flow), []);
  flow = moveBlock(flow, out.id, {});
  assert.match(analyzeFlow(flow)[0].text, /no loop to leave/);
  assert.equal(analyzeFlow(flow)[0].blockId, out.id);
  assert.deepEqual(normalizeFlow(JSON.parse(JSON.stringify(flow))), flow);
  assert.equal(normalizeFlow({ blocks: [{ type: 'BREAK', levels: 'x' }] }).blocks[0].levels, 1);
});

test('says when blocks can never be reached, without keeping the flow from running', () => {
  const { notesOf } = model;
  const notes = (blocks) => { const flow = flowOf(blocks); return [notesOf(flow).size, analyzeFlow(flow).length]; };
  assert.deepEqual(notes([loop({ forever: true }, [key('A')]), key('B')]), [1, 0]);
  assert.deepEqual(notes([loop({ forever: true }, [key('A')])]), [0, 0]); // nothing after it
  assert.deepEqual(notes([loop({ count: 3 }, [key('A')]), key('B')]), [0, 0]);
  assert.deepEqual(notes([loop({ forever: true }, [IF(1, [leave()])]), key('B')]), [0, 0]);
  assert.deepEqual(notes([loop({ count: 2 }, [loop({ forever: true }, [key('A')])])]), [1, 0]); // round 2 never comes
  assert.deepEqual(notes([IF(1, [loop({ forever: true }, [key('A')])]), key('B')]), [1, 0]);
  assert.deepEqual(notes([loop({ forever: true }, [loop({ forever: true }, [leave(2)]), key('A')]), key('B')]), [1, 0]); // the inner loop is only left together with the outer one
  assert.deepEqual(notes([loop({}, [leave(), key('A')])]), [1, 0]);
  assert.deepEqual(notes([createBlock('STOP'), key('A')]), [1, 0]);
});
