// "Allow for 1 hour": when an AI may run something without the user being asked again
import test from 'node:test';
import assert from 'node:assert/strict';
import { AWAY_MS, createPass, isLeftAlone, PASS_MS } from '../src/services/aiPass.js';

const game = { process: 'game', isMuMu: false };
const make = () => {
  const clock = { now: 1000 };
  return { clock, pass: createPass(() => clock.now) };
};

test('nothing is allowed until the user says so', () => {
  const { pass } = make();
  assert.equal(pass.modeFor(game), null);
  assert.equal(pass.minutesLeft(), 0);
});

test('it keeps the way of pressing the user chose, and ends after an hour', () => {
  const { pass, clock } = make();
  pass.give({ ...game, mode: 'pc' });
  assert.equal(pass.modeFor(game), 'pc');
  clock.now += PASS_MS - 1;
  assert.equal(pass.modeFor(game), 'pc');
  assert.equal(pass.minutesLeft(), 1);
  clock.now += 1;
  assert.equal(pass.modeFor(game), null);
  assert.equal(pass.minutesLeft(), 0);
});

test('using it does not make it last longer', () => {
  const { pass, clock } = make();
  pass.give({ ...game, mode: 'window' });
  for (let i = 0; i < 6; i++) { clock.now += PASS_MS / 6; pass.modeFor(game); }
  assert.equal(pass.current(), null);
});

test('another window ends it for good', () => {
  const { pass } = make();
  pass.give({ ...game, mode: 'pc' });
  assert.equal(pass.modeFor({ process: 'bank', isMuMu: false }), null);
  assert.equal(pass.modeFor(game), null);
  pass.give({ ...game, mode: 'pc' });
  assert.equal(pass.modeFor({ process: 'game', isMuMu: true }), null);
});

test('it can be taken back', () => {
  const { pass } = make();
  pass.give({ ...game, mode: 'pc' });
  pass.end();
  assert.equal(pass.modeFor(game), null);
});

test('no countdown only while the real mouse lies where the AI left it, for half a minute', () => {
  const left = { at: 1000, x: 500, y: 300 };
  assert.equal(isLeftAlone(left, { x: 501, y: 298 }, 9000), true);
  assert.equal(isLeftAlone(left, { x: 520, y: 300 }, 9000), false, 'the user moved it');
  assert.equal(isLeftAlone(left, { x: 500, y: 300 }, 1000 + AWAY_MS), false, 'too long ago');
  assert.equal(isLeftAlone(null, { x: 500, y: 300 }, 9000), false);
  assert.equal(isLeftAlone(left, null, 9000), false, 'nobody knows where it is');
});

test('another way of pressing is a new question, and what was allowed stays', () => {
  const { pass } = make();
  pass.give({ ...game, mode: 'window' });
  assert.equal(pass.modeFor({ ...game, wanted: 'pc' }), null);
  assert.equal(pass.modeFor({ ...game, wanted: 'window' }), 'window');
  assert.equal(pass.modeFor(game), 'window');
});
