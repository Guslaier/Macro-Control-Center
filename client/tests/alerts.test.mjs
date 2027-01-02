// Alerts: the block in a flow, the sound and the text, and what is said when a flow ends by itself
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const shown = [];
let tones = 0;
const node = () => ({ connect: (to) => to, start: () => { tones += 1; }, stop() {}, frequency: {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } });
globalThis.window = { electronAPI: { showAlert: (alert) => shown.push(alert) } };
globalThis.AudioContext = class { currentTime = 0; destination = {}; resume = async () => {}; createOscillator = node; createGain = node; };

const { alertAtEnd, alertSound, showAlert } = await import('../src/services/alerts.js');
const { flowControl } = await import('../src/services/flowControl.js');
const { FlowRunner } = await import('../src/services/flowRunner.js');
const { MAX_ALERT, analyzeFlow, normalizeFlow, renameSensor } = await import('../src/services/flowModel.js');

let now = 1e6; // every test starts long after the one before
beforeEach(() => {
  shown.length = 0;
  tones = 0;
  now += 1e6;
  alertAtEnd.set(true);
  alertSound.set(true);
});
const flowOf = (blocks) => normalizeFlow({ process: 'game', sensors: [{ kind: 'bar', name: 'bar', dir: 'right', area: { x: 0, y: 0, w: 1, h: 0.1 }, colors: [[1, 2, 3]] }], blocks });
const NOTIFY = (text, more) => ({ type: 'NOTIFY', text, ...more });

async function run(blocks) {
  const did = [], log = [];
  let t = 0;
  const runner = new FlowRunner({
    eyes: { front: async () => ({ process: 'game', x: 0, y: 0, w: 800, h: 600 }), cursor: async () => ({ x: 1, y: 1 }), read: async ({ sensors }) => Object.fromEntries(sensors.map((s) => [s.name, { value: 41.66, seen: true }])) },
    hands: { isDry: false, start: async () => {}, stop: async () => {}, release: async () => {} },
    now: () => t, sleep: async (ms) => { t += ms; }, onLog: (l) => log.push(l.text), onAlert: (a) => did.push(a)
  });
  return { result: await runner.run(flowOf(blocks)), did, log };
}

test('the block is kept as it is, and says what is missing', () => {
  const [a, b] = flowOf([NOTIFY('x'.repeat(500)), NOTIFY('Done', { sound: false })]).blocks;
  assert.deepEqual([a.text.length, a.sound, b.text, b.sound], [MAX_ALERT, true, 'Done', false]);
  assert.deepEqual(analyzeFlow(flowOf([NOTIFY('Done')])), []);
  assert.deepEqual(analyzeFlow(flowOf([NOTIFY('  ')])).map((p) => p.text), ['Write what the alert should say.']);
});

test('values and formulas in the text are filled in, anything else stays', async () => {
  const { result, did, log } = await run([{ type: 'SET', name: 'fish', formula: '3' }, NOTIFY('{fish} fish, {fish + 1} next, {bar} %, {lost} {what?} {}', { sound: false }), { type: 'STOP' }]);
  assert.equal(result.ok, true);
  assert.deepEqual(did, [{ text: '3 fish, 4 next, 41.7 %, {lost} {what?} {}', hasSound: false }]);
  assert.ok(log.includes('Alert: 3 fish, 4 next, 41.7 %, {lost} {what?} {}'));
});

test('a value that gets another name has it in the text too', () => {
  const flow = flowOf([NOTIFY('bar is at {bar}')]);
  assert.equal(renameSensor(flow, flow.sensors[0].id, 'power').blocks[0].text, 'bar is at {power}');
});

test('an alert is shown and heard, but not again and again', () => {
  const alert = { title: 'Fishing', text: 'No bait' };
  assert.equal(showAlert(alert, now), true);
  assert.deepEqual([shown, tones], [[{ ...alert, kind: 'info' }], 3]);
  assert.equal(showAlert(alert, now + 1000), false);
  assert.equal(showAlert({ ...alert, text: 'Lost one' }, now + 1200), true, 'another text is news');
  assert.equal(showAlert(alert, now + 5000), true);
  assert.equal(shown.length, 3);
});

test('without sound it is only shown', () => {
  showAlert({ title: 'a', text: 'silent block', hasSound: false }, now);
  alertSound.set(false);
  showAlert({ title: 'a', text: 'silent app' }, now + 5000);
  assert.deepEqual([shown.length, tones], [2, 0]);
});

test('the end of a flow is told when nobody asked for it and nobody looks', () => {
  const flow = { name: 'Fishing' };
  const tell = (why, change, count, result = { ok: true, text: why }) => {
    Object.assign(flowControl, { isAsked: false, toldAt: -Infinity });
    delete globalThis.document;
    alertAtEnd.set(true);
    change();
    shown.length = 0;
    flowControl.tellEnd(flow, result);
    assert.equal(shown.length, count, why);
  };
  tell('by itself', () => {}, 1);
  tell('with an error', () => {}, 1, { ok: false, text: 'The window is gone' });
  assert.deepEqual(shown, [{ title: 'Fishing', text: 'The window is gone', kind: 'error' }]);
  tell('the user stopped it', () => flowControl.stop(), 0);
  tell('the user sees it', () => { globalThis.document = { hasFocus: () => true }; }, 0);
  tell('the app is not in front', () => { globalThis.document = { hasFocus: () => false }; }, 1);
  tell('turned off', () => alertAtEnd.set(false), 0);
  tell('a block has just said why', () => { flowControl.toldAt = Date.now(); }, 0);
  delete globalThis.document;
});
