import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeProfile, buildSyncPacket, normalizeProfile, clampInt, formatDuration, DEFAULT_LIMITS } from '../src/services/macroModel.js';
import { eventsToSteps } from '../src/services/recorder.js';
import { textToSteps } from '../src/services/textToSteps.js';
import { resolveKey, resolveKeyFromEvent, KEY_DEFINITIONS } from '../src/services/keyCatalog.js';
import { shortcutFromEvent, shortcutProblem, DEFAULT_SHORTCUTS } from '../src/services/shortcutSettings.js';
import { createRunSession } from '../src/hooks/useRunSession.js';

const profile = (steps, extra = {}) => normalizeProfile({ name: 'T', steps, ...extra });
const payload = (p) => JSON.parse(buildSyncPacket(p).packet.slice(5));

// What the firmware does with a step, including its defaults
const asFirmware = (s) => ({ a: s.a ?? 'TAP', k: s.k ?? 0, d: s.d ?? 50, j: s.j ?? 0 });
const short = (steps) => steps.map((s) => (s.action === 'DELAY' ? `wait${s.duration}` : `${s.action}:${s.key}`)).join(' ');

test('a packet means the same to the firmware as the macro on screen', () => {
  const p = profile([
    { action: 'TAP', key: 'A', duration: 50, jitter: 0 },
    { action: 'TAP', key: 'ENTER', duration: 120, jitter: 7 },
    { action: 'DELAY', key: '', duration: 1500, jitter: 0 },
    { action: 'DOWN', key: 'L_SHIFT', duration: 60 },
    { action: 'UP', key: 'L_SHIFT', duration: 60 }
  ], { loopMode: 'count', targetLoops: 3 });
  const sent = payload(p);
  assert.equal(sent.m, 'count');
  assert.equal(sent.tl, 3);
  assert.deepEqual(sent.s.map(asFirmware).slice(0, 3), [
    { a: 'TAP', k: 97, d: 50, j: 0 }, { a: 'TAP', k: 0xB0, d: 120, j: 7 }, { a: 'DELAY', k: 0, d: 1500, j: 0 }
  ]);
  assert.deepEqual(sent.s.slice(3), [{ a: 'DOWN', k: 0x81 }, { a: 'UP', k: 0x81 }]);
});

test('macros that do not fit are refused before they are sent', () => {
  const steps = (n) => Array.from({ length: n }, () => ({ action: 'TAP', key: 'F1', duration: 1234, jitter: 15 }));
  assert.equal(analyzeProfile(profile(steps(40))).ok, true);
  assert.match(analyzeProfile(profile(steps(100)), DEFAULT_LIMITS).errors[0], /bytes/);
  assert.equal(analyzeProfile(profile(steps(128)), { fw: '2.1.0', rx: 8192, maxSteps: 128 }).ok, true);
  assert.match(analyzeProfile(profile(steps(129)), { fw: '2.1.0', rx: 8192, maxSteps: 128 }).errors[0], /129 steps/);
});

test('a Thai profile name is cut between characters and stays inside 31 bytes', () => {
  const name = payload(profile([], { name: 'มาโครทดสอบภาษาไทยยาวมาก' })).p;
  assert.ok(new TextEncoder().encode(name).length <= 31);
  assert.ok('มาโครทดสอบภาษาไทยยาวมาก'.startsWith(name));
});

test('held keys that are never released are reported', () => {
  const check = (...steps) => analyzeProfile(profile(steps));
  assert.match(check({ action: 'DOWN', key: 'W' }).warnings[0], /never released/);
  assert.match(check({ action: 'UP', key: 'W' }).warnings[0], /nothing before it/);
  assert.deepEqual(check({ action: 'DOWN', key: 'W' }, { action: 'UP', key: 'W' }).warnings, []);
  assert.equal(check({ action: 'TAP', key: 'NOPE' }).ok, false);
});

test('damaged imported data is cleaned up', () => {
  const p = normalizeProfile({ name: 5, loopMode: 'x', targetLoops: -4, steps: [null, { action: 'BOOM', duration: 'abc', jitter: 1e9 }, { id: 'a' }, { id: 'a' }] });
  assert.equal(p.loopMode, 'infinite');
  assert.equal(p.targetLoops, 1);
  assert.deepEqual([p.steps[1].action, p.steps[1].duration, p.steps[1].jitter], ['TAP', 50, 1000]);
  assert.equal(new Set(p.steps.map((s) => s.id)).size, 4);
  assert.equal(clampInt('', 1, 9, 5), 5);
});

test('separate key presses are recorded as taps with waits', () => {
  const steps = eventsToSteps([
    { type: 'down', key: 'Q', t: 1000 }, { type: 'up', key: 'Q', t: 1080 },
    { type: 'down', key: 'W', t: 1280 }, { type: 'up', key: 'W', t: 1340 }
  ]);
  assert.equal(short(steps), 'TAP:Q wait200 TAP:W');
  assert.deepEqual([steps[0].duration, steps[2].duration], [80, 60]);
});

test('Ctrl+C is recorded as a combo', () => {
  const steps = eventsToSteps([
    { type: 'down', key: 'L_CTRL', t: 0 }, { type: 'down', key: 'C', t: 100 },
    { type: 'up', key: 'C', t: 160 }, { type: 'up', key: 'L_CTRL', t: 220 }
  ]);
  assert.equal(short(steps), 'DOWN:L_CTRL wait100 TAP:C wait60 UP:L_CTRL');
});

test('keys still held when recording ends are released', () => {
  assert.equal(short(eventsToSteps([
    { type: 'up', key: 'ALT', t: 0 }, { type: 'down', key: 'W', t: 10 }, { type: 'down', key: 'D', t: 100 }
  ])), 'DOWN:W wait90 TAP:D UP:W');
  assert.deepEqual(eventsToSteps([]), []);
});

test('text becomes key presses, holding Shift only where needed', () => {
  assert.equal(short(textToSteps('Hi!', { gapMs: 0 }).steps), 'DOWN:L_SHIFT TAP:H UP:L_SHIFT TAP:I DOWN:L_SHIFT TAP:1 UP:L_SHIFT');
  assert.equal(short(textToSteps('a\r\nb', { gapMs: 0 }).steps), 'TAP:A TAP:ENTER TAP:B');
  assert.deepEqual(textToSteps('กa').unsupported, ['ก']);
  let ascii = '';
  for (let c = 32; c < 127; c++) ascii += String.fromCharCode(c);
  const all = textToSteps(ascii);
  assert.deepEqual(all.unsupported, []);
  assert.equal(analyzeProfile(profile(all.steps), { rx: 1e6, maxSteps: 1e6 }).warnings.length, 0);
  assert.ok(all.steps.every((s) => s.action === 'DELAY' || resolveKey(s.key).code));
});

test('key lookups', () => {
  assert.equal(resolveKey(' ').id, 'SPACE');
  assert.equal(resolveKeyFromEvent({ code: 'KeyS', key: 'ห' }).id, 'S');
  assert.equal(resolveKeyFromEvent({ code: 'F13', key: 'F13' }).code, 0);
  assert.equal(new Set(KEY_DEFINITIONS.map((k) => k.code)).size, KEY_DEFINITIONS.length);
  for (const k of KEY_DEFINITIONS) assert.equal(resolveKey(k.id), k);
});

test('hotkeys: valid names, no typing keys, no duplicates', () => {
  const press = (code, mods = {}) => shortcutFromEvent({ code, ...mods });
  assert.equal(press('ArrowUp', { ctrlKey: true }), 'Ctrl+Up');
  assert.equal(press('KeyA', { altKey: true, shiftKey: true }), 'Alt+Shift+A');
  assert.equal(shortcutProblem('toggleRun', 'F10', DEFAULT_SHORTCUTS), null);
  assert.match(shortcutProblem('toggleRun', 'F8', DEFAULT_SHORTCUTS), /already used for Emergency stop/);
  assert.match(shortcutProblem('toggleRun', 'Shift+A', DEFAULT_SHORTCUTS), /needed for typing/);
});

test('the run timer ignores paused time and keeps the last result', () => {
  const s = createRunSession();
  s.update('run', 0, 0);
  s.update('run', 4, 10000);
  s.update('pause', 5, 12000);
  assert.equal(s.read(60000).elapsedMs, 12000);
  s.update('run', 5, 60000);
  s.update('idle', 0, 63000);
  const end = s.read(99999);
  assert.deepEqual([end.elapsedMs, end.loops, end.isActive], [15000, 5, false]);
  s.update('run', 0, 100000);
  assert.equal(s.read(101000).elapsedMs, 1000);
  assert.equal(formatDuration(3661000), '1:01:01');
});

test('held keys are drawn from the first press to the last release', async () => {
  const { heldRail } = await import('../src/services/heldRail.js');
  const step = (action, key = '') => ({ action, key });
  assert.deepEqual(heldRail([step('TAP', 'A'), step('DOWN', 'L_CTRL'), step('TAP', 'C'), step('DELAY'), step('UP', 'L_CTRL'), step('TAP', 'B')]),
    [null, 'start', 'mid', 'mid', 'end', null]);
  assert.deepEqual(heldRail([step('DOWN', 'W'), step('DOWN', 'A'), step('UP', 'W'), step('UP', 'A')]), ['start', 'mid', 'mid', 'end']);
  assert.deepEqual(heldRail([step('UP', 'W')]), [null]);
  assert.deepEqual(heldRail(undefined), []);
});
