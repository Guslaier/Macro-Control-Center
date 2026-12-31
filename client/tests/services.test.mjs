import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { createStore } = createRequire(import.meta.url)('../electron/store.cjs');
const { profileStorage } = await import('../src/services/profileStorage.js');
const { storage } = await import('../src/services/storage.js');
const { FocusGuardService } = await import('../src/services/focusGuardService.js');
const { SerialManager } = await import('../src/services/serialManager.js');

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcc-test-')), 'data.json');

test('saved data survives a damaged file', () => {
  const file = tempFile();
  const store = createStore(file);
  store.set('a', '1');
  store.set('a', '2');
  assert.equal(createStore(file).get('a'), '2');

  fs.writeFileSync(file, '{"a": "2", "b'); // cut off in the middle of a write
  const recovered = createStore(file);
  assert.equal(recovered.recoveredFromBackup, true);
  assert.equal(recovered.get('a'), '1');
  assert.ok(fs.readdirSync(path.dirname(file)).some((f) => f.includes('.corrupt-')));
  recovered.set('a', '3');
  assert.equal(createStore(file).get('a'), '3');
  assert.equal(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')).a, '1');
});

test('profiles: create, copy, import and delete never lose anything', () => {
  const [first] = profileStorage.getProfiles();
  const made = profileStorage.createProfile('Macro');
  assert.equal(profileStorage.createProfile('Macro').name, 'Macro 2');
  profileStorage.updateProfile({ ...made, steps: [{ action: 'TAP', key: 'A', duration: 60 }] });
  const copy = profileStorage.duplicateProfile(made.id);
  assert.notEqual(copy.id, made.id);

  const before = profileStorage.getProfiles().length;
  const backup = { type: 'macro-control-center-backup', version: 1, profiles: profileStorage.getProfiles() };
  assert.equal(profileStorage.importFromJson(`\uFEFF${JSON.stringify(backup)}`).length, before);
  assert.equal(profileStorage.getProfiles().length, before * 2);
  assert.equal(new Set(profileStorage.getProfiles().map((p) => p.id)).size, before * 2);
  assert.throws(() => profileStorage.importFromJson('nope'), /not valid JSON/);
  assert.throws(() => profileStorage.importFromJson('{"a":1}'), /No macros/);

  profileStorage.setActiveProfileId('gone');
  assert.equal(profileStorage.getActiveProfileId(), first.id);
  for (const p of profileStorage.getProfiles()) profileStorage.deleteProfile(p.id);
  assert.equal(profileStorage.getProfiles().length, 1);
  assert.equal(profileStorage.getProfiles()[0].steps.length, 0);
});

test('unreadable profile data is put aside, not overwritten', () => {
  storage.setItem('macro_control_center_profiles_v2', '[{"broken');
  assert.equal(profileStorage.getProfiles().length, 1);
  assert.equal(storage.getItem('macro_control_center_profiles_v2_unreadable'), '[{"broken');
});

test('focus guard only resumes what it paused itself', () => {
  const guard = new FocusGuardService();
  guard.setEnabled(true);
  guard.setTarget('notepad', 'Untitled');
  const game = { process: 'Notepad', title: 'x' };
  const other = { process: 'chrome', title: 'Untitled' };
  assert.equal(guard.evaluateFocusChange({ process: 'electron', isSelf: true }, 'run'), null);
  assert.equal(guard.evaluateFocusChange(other, 'run'), 'PAUSE');
  assert.equal(guard.evaluateFocusChange(game, 'pause'), 'RESUME');

  guard.evaluateFocusChange(other, 'run');
  guard.clearAutoPause(); // the user pressed Pause or Stop meanwhile
  assert.equal(guard.evaluateFocusChange(game, 'pause'), null);

  guard.evaluateFocusChange(other, 'run');
  assert.equal(guard.evaluateFocusChange(game, 'idle'), null);
  assert.equal(guard.isAutoPaused, false);
  guard.setEnabled(false);
  assert.equal(guard.evaluateFocusChange(other, 'run'), null);
});

test('the board: waits for boot, ignores old-firmware noise, clears state when lost', async () => {
  const m = new SerialManager({ passive: true });
  const sent = [];
  m.sendRaw = async (p) => { sent.push(p.trim()); return true; };
  m.passive = false;
  m.startHeartbeat = () => {};
  m.wantConnection = false;
  const macro = { id: 'x', name: 'M', loopMode: 'once', targetLoops: 1, microPauseInterval: 0, steps: [{ action: 'TAP', key: 'A', duration: 60, jitter: 0 }] };

  assert.equal((await m.syncProfile(macro)).ok, false);
  m.handleStatus({ connected: true, port: 'COM9' });
  m.handleIncomingLine('ets Jul 29 2019 12:21:46');
  m.handleIncomingLine('rst:0x1 (POWERON_RESET),boot:0x13');
  assert.equal(m.isReady, false);
  m.handleIncomingLine('STAT:{"st":"idle","step":1,"total":0,"loop":0,"target":0,"j_ms":0,"ble":1}');
  assert.equal(m.isReady, true);
  assert.deepEqual(sent, ['CMD:INFO', 'CMD:STATUS']);
  m.handleIncomingLine('ERR:UNKNOWN_CMD');
  assert.equal(m.limits.fw, null);

  const sync = m.syncProfile(macro);
  await new Promise((r) => setTimeout(r, 5));
  assert.match(sent.at(-1), /^SYNC:/);
  m.handleIncomingLine('ACK:SYNC_OK');
  assert.deepEqual(await sync, { ok: true });
  const count = sent.length;
  assert.equal((await m.syncProfile(macro)).unchanged, true);
  assert.equal(sent.length, count, 'an unchanged macro is not written to flash again');

  m.handleIncomingLine('ACK:RUN_OK');
  assert.equal(m.telemetry.state, 'run');
  assert.match((await m.syncProfile({ ...macro, name: 'Z' })).error, /Stop it first/);
  m.handleIncomingLine('WARN:KILL_SWITCH');
  assert.equal(m.telemetry.state, 'stop');
  m.handleIncomingLine('ACK:RUN_OK');
  m.handleIncomingLine('rst:0xc (SW_CPU_RESET),boot:0x13');
  assert.deepEqual([m.isReady, m.telemetry.state, m.isSynced(macro)], [false, 'idle', false]);

  m.handleIncomingLine('ACK:PONG');
  const lost = m.syncProfile(macro);
  await new Promise((r) => setTimeout(r, 5));
  m.handleStatus({ connected: false, manual: true });
  assert.match((await lost).error, /lost/);
  assert.deepEqual([m.telemetry.state, m.telemetry.ble], ['idle', 0]);
});

test('opening the port does not look like a press of the BOOT button', () => {
  const m = new SerialManager({ passive: true });
  const alerts = [];
  m.onLog((entry) => { if (entry.notify) alerts.push(entry.text); });

  // Real boards report this right after the port opens, because the USB chip pulses the BOOT line
  m.handleStatus({ connected: true, port: 'COM9' });
  m.handleIncomingLine('WARN:KILL_SWITCH');
  assert.deepEqual(alerts, []);

  // Later it is a real press
  m.connectedAt -= 60000;
  m.handleIncomingLine('ACK:RUN_OK');
  m.handleIncomingLine('WARN:KILL_SWITCH');
  assert.equal(m.telemetry.state, 'stop');
  assert.match(alerts.join(), /BOOT button/);
});

test('what Start runs: a macro as before, a flow when only that has something to run, then what was chosen', async () => {
  const { runTarget } = await import('../src/services/runTarget.js');
  const { normalizeProfile } = await import('../src/services/macroModel.js');
  const { normalizeFlow } = await import('../src/services/flowModel.js');
  const empty = normalizeProfile({ id: 'm', steps: [] });
  const full = normalizeProfile({ id: 'm', steps: [{ action: 'TAP', key: 'A', duration: 60 }] });
  const flow = normalizeFlow({ id: 'f', blocks: [{ type: 'WAIT', ms: 100 }] });

  assert.equal(runTarget.load(empty, flow), 'f');
  assert.equal(runTarget.load(full, flow), 'f'); // steps that are added later do not change the choice
  runTarget.setFlowId(null);
  assert.equal(runTarget.load(empty, flow), null); // choosing an empty macro is a choice too

  storage.cache = Object.fromEntries(Object.entries(storage.cache).filter(([key]) => !key.includes('run_flow')));
  assert.equal(runTarget.load(full, flow), null);
});
