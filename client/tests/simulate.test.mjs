// The simulator on a made-up game: a box that falls, and goes up while the button is held.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRule, normalizeFlow } from '../src/services/flowModel.js';
import { combinations, learn, simulate } from '../src/services/simulate.js';

const flow = normalizeFlow({ sensors: [{ name: 'box', kind: 'spot' }, { name: 'fish', kind: 'spot' }] });
const GAME = { held: 180, free: -160, drag: 1.2, delay: 0.04 };

/** A badly tuned player: reacts late and without looking ahead */
function record({ seconds = 40, lead = 0, gap = null } = {}) {
  const rows = [];
  const [box, keys] = [{ v: 40, speed: 0 }, []];
  let isHeld = false;
  for (let i = 0; i < seconds * 60; i++) {
    const t = i / 60;
    const fish = 50 + 25 * Math.sin(t * 0.9) + 8 * Math.sin(t * 2.3);
    const error = box.v + box.speed * lead - fish;
    if (error < -3) isHeld = true;
    if (error > 3) isHeld = false;
    keys.push(isHeld);
    const active = keys[Math.max(0, i - Math.round(GAME.delay * 60))];
    box.speed += ((active ? GAME.held : GAME.free) - GAME.drag * box.speed) / 60;
    box.v += box.speed / 60;
    if (box.v < 0 || box.v > 100) Object.assign(box, { v: Math.max(0, Math.min(100, box.v)), speed: 0 });
    const isSeen = !gap || t < gap[0] || t > gap[1];
    if (i % 2 === 0) rows.push({ t: Math.round(t * 1000), v: { box: Math.round(box.v * 10) / 10, fish: Math.round(fish * 10) / 10 }, seen: isSeen ? ['box', 'fish'] : ['fish'], held: isHeld ? [-2] : [] });
  }
  return rows;
}
const rule = createRule({ kind: 'follow', key: 'MOUSE_RIGHT', value: 'box', target: 'fish', lead: 0, targetLead: 0, dead: 3 });

test('learns how the value moves from a recording', () => {
  const rows = record();
  const piece = rows.map(({ t, v, held }) => ({ t: t / 1000, v, isHeld: held.length > 0 }));
  const m = learn([piece], 'box');
  assert.ok(Math.abs(m.held - GAME.held) < 40, `held ${m.held}`);
  assert.ok(Math.abs(m.free - GAME.free) < 40, `free ${m.free}`);
  assert.ok(m.error < 2.5, `a prediction of 0.3 s is ${m.error} off`);
});

test('finds better numbers than the ones of the recording', async () => {
  let pauses = 0;
  const answer = await simulate(flow, rule, record(), -2, { breathe: async () => { pauses += 1; } });
  assert.ok(!answer.error, answer.error);
  assert.ok(answer.asRecorded.onTarget < 70, `recorded ${answer.asRecorded.onTarget}`);
  assert.ok(Math.abs(answer.present.onTarget - answer.asRecorded.onTarget) < 20, `the same numbers play alike: ${answer.present.onTarget} and ${answer.asRecorded.onTarget}`);
  assert.ok(answer.best[0].onTarget > 90, `best ${JSON.stringify(answer.best[0])}`);
  assert.ok(answer.best[0].onTarget >= answer.worst.onTarget);
  assert.ok(pauses > 100, 'the app can do other things meanwhile');
});

test('says why it cannot learn', async () => {
  assert.match((await simulate(flow, rule, record({ seconds: 1 }), -2)).error, /longer one/);
  assert.match((await simulate(flow, rule, record().map((r) => ({ ...r, held: [] })), -2)).error, /never pressed/);
  assert.match((await simulate(flow, { ...rule, target: 'bird' }, record(), -2)).error, /bird/);
  assert.match((await simulate(flow, rule, record(), -2, { vary: { lead: Array(300).fill(1) } })).error, /300/);
  assert.ok(!(await simulate(flow, rule, record({ gap: [10, 15] }), -2, { vary: { lead: [0, 100] } })).error, 'a gap is left out');
  assert.equal(combinations({ a: [1, 2], b: [3, 4, 5] }).length, 6);
});
