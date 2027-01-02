// Trying a whole flow on recorded pictures, with a pretend recording
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlow } from '../src/services/flowModel.js';
import { pressesWith, scoreOf, tryOnRecording } from '../src/services/replay.js';

const area = { x: 0, y: 0, w: 1, h: 1 };
const float = { id: 'read_f', kind: 'share', name: 'float', area, colors: [[1, 2, 3]] };
const look = { id: 'a'.repeat(16), dpi: 96, w: 20, h: 10 };
const click = (id) => ({ id, type: 'CLICK', button: 'right', place: { kind: 'here' } });
// Casts, waits until the float is gone, pulls
const fishing = (more = {}, sensor = float) => normalizeFlow({
  process: 'game', loopMode: 'infinite', sensors: [sensor],
  blocks: [
    click('cast'), { type: 'WAIT', ms: 1000 },
    { type: 'IF', waitMs: 20000, conditions: [{ formula: 'float = 0' }], then: [click('pull'), { type: 'SET', name: 'caught', formula: 'caught + 1' }], else: [{ type: 'SET', name: 'lost', formula: 'lost + 1' }], ...more },
    { type: 'WAIT', ms: 500 }
  ]
});
const BITES = [5000, 11000, 17500];
const pictures = Array.from({ length: 100 }, (_, i) => i * 200);
/** The float is away for a moment at 3000, which is no bite */
const isThere = (ms) => !(ms >= 3000 && ms < 3150) && !BITES.some((b) => ms >= b && ms < b + 900);
const asked = [];
const measure = async (part, sensors, checks) => {
  asked.push(...part);
  return part.map((ms) => ({ values: Object.fromEntries(sensors.map((s) => [s.name, { value: isThere(ms) ? 5 : 0, seen: isThere(ms) }])), checks: checks.map(() => ({ met: ms > 2000, spot: { x: 5, y: 5, w: 20, h: 10 }, scores: [0.9] })) }));
};
const recorded = (flow) => BITES.flatMap((b) => [{ t: b + 300, type: 'do', text: 'x', blockId: 'pull' }, { t: b + 1000, type: 'do', text: 'x', blockId: 'cast' }]).concat({ t: 50, type: 'do', text: 'x', blockId: 'cast' }).sort((a, b) => a.t - b.t);
const pulls = (r) => r.presses.filter((p) => p.blockId === 'pull').map((p) => p.t);

test('a flow is tried on a recording, and its presses are where they belong', async () => {
  const flow = fishing({ sure: 4 });
  const progress = [];
  const r = await tryOnRecording(flow, { pictures, events: recorded(), recordedFlow: fishing(), size: { w: 800, h: 600 } }, { measure, onProgress: (p) => progress.push(p) });
  assert.match(r.text, /recording is over/);
  assert.equal(r.values.caught, 3);
  assert.deepEqual(scoreOf(pressesWith(flow, r.presses, 'MOUSE_RIGHT').filter((p) => p.blockId === 'pull'), BITES, 900), { right: BITES.map((b, i) => ({ expected: b, at: pulls(r)[i] })), missed: [], wrong: [] });
  assert.equal(r.recorded.length, 7);
  assert.ok(progress.at(-1) === 1 && progress.every((p) => p >= 0 && p <= 1));
  assert.ok(asked.length <= pictures.length, 'no picture is read twice for the same question');
});

test('a mistake of the flow shows', async () => {
  const r = await tryOnRecording(fishing(), { pictures, events: recorded(), recordedFlow: fishing() }, { measure });
  const { wrong } = scoreOf(r.presses.filter((p) => p.blockId === 'pull'), BITES, 700);
  assert.ok(wrong.length === 1 && Math.abs(wrong[0] - 3000) < 300, `pulls at ${pulls(r)}: one look is fooled by the moment at 3000`);
});

test('where the recorded run pressed the same a little later, it goes on from there', async () => {
  const early = fishing({ sure: 2 });
  const r = await tryOnRecording(early, { pictures, events: recorded(), recordedFlow: fishing() }, { measure });
  assert.ok(r.joined.length > 0);
  for (const { t, to } of r.joined) assert.ok(to > t && to - t <= 2500);
  const without = await tryOnRecording(early, { pictures }, { measure });
  assert.deepEqual([without.joined.length, without.recorded.length], [0, 0], 'without a recorded flow there is nothing to join');
});

test('only a part of it, and with an end when there is no time', async () => {
  const part = await tryOnRecording(fishing({ sure: 4 }), { pictures }, { measure, from: 9000, to: 13000 });
  assert.ok(part.lines.every((l) => l.t >= 9000) && part.to <= 13000);
  assert.ok(pulls(part).some((ms) => ms > 11000 && ms < 11700), `${pulls(part)}`);
  let left = 40;
  const cut = await tryOnRecording(fishing(), { pictures }, { measure, isOver: () => left-- < 0 });
  assert.ok(cut.isCut && cut.to < 19000);
  await assert.rejects(tryOnRecording(fishing(), { pictures: [] }, { measure }), /no pictures/);
});

test('what the recorded run has read itself is used, as long as the value is set up the same', async () => {
  // Read many times a second, so it knows of a bite that no picture shows
  const values = Array.from({ length: 2000 }, (_, i) => ({ t: i * 10, v: { float: i * 10 > 8050 && i * 10 < 8180 ? 0 : 5 }, seen: ['float'] }));
  const wait = (sensor) => normalizeFlow({ process: 'game', sensors: [sensor], blocks: [{ type: 'LIVE', maxMs: 15000, until: 'float = 0', sure: 5, rules: [] }, click('pull')] });
  const source = { pictures, values, recordedFlow: { ...wait(float), blocks: wait(float).blocks }, events: [] };
  source.events = [{ t: 30, type: 'do', text: 'live', blockId: source.recordedFlow.blocks[0].id }, { t: 15000, type: 'no', text: 'over', blockId: source.recordedFlow.blocks[0].id }];
  const same = await tryOnRecording(wait(float), source, { measure: async () => assert.fail('no picture is needed') });
  assert.ok(Math.abs(pulls(same)[0] - 8100) < 150, `${pulls(same)}`);
  const other = await tryOnRecording(wait({ ...float, tolerance: 77 }), source, { measure });
  assert.ok(pulls(other)[0] >= 3000 && pulls(other)[0] < 3300, `from the pictures, where it is away at 3000: ${pulls(other)}`);
});

test('live control is over when it was over in the recording', async () => {
  const live = { id: 'live', type: 'LIVE', maxMs: 60000, rules: [{ kind: 'follow', key: 'A', value: 'float', target: '50' }] };
  const flow = normalizeFlow({ process: 'game', sensors: [float], blocks: [live, { type: 'SET', name: 'after', formula: 'time' }] });
  const events = [{ t: 100, type: 'do', text: 'on', blockId: 'live' }, { t: 4100, type: 'yes', text: 'off', blockId: 'live' }];
  const r = await tryOnRecording(flow, { pictures, events, recordedFlow: flow }, { measure });
  assert.ok(r.values.after > 4 && r.values.after < 4.4, `${r.values.after}`);
  assert.ok(r.held.length >= 1 && r.held[0].isDown, 'and it says what it would have held');
});

test('pictures are looked for as well, and functions are followed', async () => {
  const flow = normalizeFlow({ process: 'game', blocks: [{ type: 'CALL', functionId: 'f' }], functions: [{ name: 'f', blocks: [{ type: 'IF', waitMs: 9000, conditions: [{ looks: [look] }], then: [{ type: 'CLICK', place: { kind: 'found' } }] }] }] });
  const r = await tryOnRecording(flow, { pictures }, { measure });
  assert.equal(r.ok, true);
  assert.equal(r.presses.length, 1);
  assert.ok(r.presses[0].t > 2000 && r.presses[0].t < 3000);
  assert.match(r.presses[0].text, /found picture \(15, 10\)/);
});
