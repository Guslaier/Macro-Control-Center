// VirtualBoard.exe in its test mode: it follows the same rules as the board, but only writes down
// what it would press. No key or mouse button of this PC is touched.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { KEY_DEFINITIONS } from '../src/services/keyCatalog.js';

const require = createRequire(import.meta.url);
const { foldersIn, isCompetitiveApp, playersIn } = require('../electron/mumu.cjs');
const EXE = path.join(import.meta.dirname, '../electron/bin/VirtualBoard.exe');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function open() {
  const child = spawn(EXE, ['--mode', 'test'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => lines.push([Date.now(), line]));
  const board = {
    child,
    lines,
    exited: new Promise((resolve) => child.on('exit', resolve)),
    send: (line) => child.stdin.write(`${line}\n`),
    did: () => lines.map(([, l]) => l).filter((l) => l.startsWith('DID:')).map((l) => l.slice(4)),
    clear: () => { lines.length = 0; },
    async until(test, ms = 3000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = lines.find(([, l]) => (typeof test === 'string' ? l === test : test.test(l)));
        if (hit) return hit;
        await sleep(3);
      }
      throw new Error(`timeout: ${test}\n${lines.map(([, l]) => l).join('\n')}`);
    }
  };
  board.beat = setInterval(() => child.stdin.write('PING:HEARTBEAT\n'), 400);
  child.on('exit', () => clearInterval(board.beat));
  child.stdin.on('error', () => {});
  return board;
}
const load = (board, s, more = {}) => board.send(`SYNC:${JSON.stringify({ n: 'T', m: 'once', tl: 1, mp: 0, s, ...more })}`);

let b;
before(() => { b = open(); });
after(() => b.child.kill());

const fresh = async () => {
  b.send('CMD:STOP');
  await b.until('ACK:STOP_OK');
  await sleep(20);
  b.clear();
};

test('answers like the board', async () => {
  b.send('CMD:INFO');
  const [, info] = await b.until(/^INFO:/);
  assert.equal(JSON.parse(info.slice(5)).live, 1);
  await b.until('ACK:PONG');
  b.send('CMD:NOPE');
  await b.until('ERR:UNKNOWN_CMD');
  b.send('CMD:PAUSE');
  await b.until('ERR:NOT_RUNNING');
  b.send('SYNC:{broken');
  await b.until('ERR:INVALID_JSON');
});

test('plays a macro once with the right times', async () => {
  await fresh();
  load(b, [{ a: 'TAP', k: 97, d: 60, j: 0 }, { a: 'DELAY', k: 0, d: 100, j: 0 }, { a: 'TAP', k: 98, d: 40, j: 0 }]);
  await b.until('ACK:SYNC_OK');
  b.send('CMD:RUN');
  await b.until(/"st":"idle","step":1,"total":3,"loop":1/);
  assert.deepEqual(b.did(), ['key 30 down', 'key 30 up', 'key 48 down', 'key 48 up']);
  const at = b.lines.filter(([, l]) => l.startsWith('DID:')).map(([t]) => t);
  assert.ok(Math.abs(at[1] - at[0] - 60) < 25, `held for ${at[1] - at[0]} ms`);
  assert.ok(Math.abs(at[2] - at[1] - 110) < 30, `waited ${at[2] - at[1]} ms`);
});

test('counts loops', async () => {
  await fresh();
  load(b, [{ a: 'TAP', k: 97, d: 5, j: 0 }], { m: 'count', tl: 4 });
  b.send('CMD:RUN');
  await b.until(/"st":"idle".*"loop":4,"target":4/);
  assert.equal(b.did().filter((l) => l === 'key 30 down').length, 4);
});

test('lets go when paused, and holds the key again afterwards', async () => {
  await fresh();
  load(b, [{ a: 'DOWN', k: 0x80, d: 0, j: 0 }, { a: 'DELAY', k: 0, d: 5000, j: 0 }]);
  b.send('CMD:RUN');
  await b.until('DID:key 29 down');
  b.send('CMD:PAUSE');
  await b.until('DID:key 29 up');
  b.clear();
  b.send('CMD:RESUME');
  await b.until('DID:key 29 down');
  b.send('CMD:STOP');
  await b.until('DID:key 29 up');
});

test('stops at once, also in the middle of a long wait', async () => {
  await fresh();
  load(b, [{ a: 'TAP', k: 97, d: 60000, j: 0 }], { m: 'inf' });
  b.send('CMD:RUN');
  await b.until('DID:key 30 down');
  await sleep(50);
  const asked = Date.now();
  b.send('CMD:STOP');
  const [at] = await b.until('DID:key 30 up');
  assert.ok(at - asked < 60, `took ${at - asked} ms`);
  b.clear();
  await sleep(150);
  assert.deepEqual(b.did(), []);
});

test('live mode moves, clicks and refuses everything after a stop', async () => {
  await fresh();
  b.send('DO:1 KDOWN 97 0');
  await b.until('FAIL:1 NOT_LIVE');
  b.send('CMD:LIVE');
  await b.until('ACK:LIVE_OK');
  ['MOVETO 300 200', 'MOVE 5 -10', 'MDOWN 1 0', 'MUP 1 0', 'WHEEL -2 0'].forEach((l, i) => b.send(`DO:${i + 2} ${l}`));
  await b.until('DONE:6');
  assert.deepEqual(b.did(), ['at 300 200', 'at 305 190', 'button 1 down 305 190', 'button 1 up 305 190', 'wheel -2']);
  b.send('DO:8 MDOWN 3 0');
  await b.until('FAIL:8 BAD_VALUE');
  b.send('DO:9 MDOWN 1 0');
  await b.until('DONE:9');
  b.clear();
  b.send('CMD:STOP');
  await b.until('DID:button 1 up 305 190');
  b.send('DO:10 KDOWN 97 0');
  await b.until('FAIL:10 NOT_LIVE');
});

test('characters that need Shift get it', async () => {
  await fresh();
  load(b, [{ a: 'TAP', k: '!'.charCodeAt(0), d: 5, j: 0 }]);
  b.send('CMD:RUN');
  await b.until(/"st":"idle".*"loop":1/);
  assert.deepEqual(b.did(), ['key 42 down', 'key 2 down', 'key 2 up', 'key 42 up']);
});

test('knows every key the app offers', async () => {
  await fresh();
  const codes = [...new Set(KEY_DEFINITIONS.filter((k) => k.category !== 'MOUSE').map((k) => k.code).filter(Boolean))];
  assert.ok(codes.length > 80, `${codes.length} keys`);
  b.send('CMD:LIVE');
  codes.forEach((code, i) => { b.send(`DO:${2 * i + 100} KDOWN ${code} 0`); b.send(`DO:${2 * i + 101} KUP ${code} 0`); });
  await b.until(`DONE:${2 * codes.length + 99}`);
  assert.deepEqual(b.lines.map(([, l]) => l).filter((l) => l.startsWith('FAIL')), []);
});

test('lets go after 2 seconds without the app', { timeout: 8000 }, async () => {
  const other = open();
  await other.until(/^STAT:/);
  load(other, [{ a: 'DOWN', k: 97, d: 0, j: 0 }, { a: 'DELAY', k: 0, d: 60000, j: 0 }]);
  other.send('CMD:RUN');
  await other.until('DID:key 30 down');
  clearInterval(other.beat);
  const silentAt = Date.now();
  const [at] = await other.until('DID:key 30 up', 4000);
  assert.ok(at - silentAt > 1400 && at - silentAt < 2500, `${at - silentAt} ms`);
  await other.until('WARN:HOST_TIMEOUT_IDLE');
  other.child.kill();
});

test('lets go and ends when the app is gone', async () => {
  const other = open();
  await other.until(/^STAT:/);
  other.send('CMD:LIVE');
  other.send('DO:1 KDOWN 97 0');
  await other.until('DONE:1');
  clearInterval(other.beat);
  other.child.stdin.end();
  await other.until('DID:key 30 up');
  assert.equal(await other.exited, 0);
});

test('understands what MuMu says about its players', () => {
  const answer = '    DisplayName    REG_SZ    MuMuPlayer\r\n    InstallLocation    REG_SZ    C:\\Program Files\\Netease\\MuMuPlayer\r\n';
  assert.deepEqual(foldersIn(answer), ['C:\\Program Files\\Netease\\MuMuPlayer']);
  const one = { index: '0', name: 'Android Device', is_android_started: true, main_wnd: '01060AE6', render_wnd: '0109092C' };
  assert.deepEqual(playersIn(one), [{ index: 0, name: 'Android Device', isRunning: true, window: 0x01060ae6, screen: 0x0109092c }]);
  assert.deepEqual(playersIn({ 1: { index: '1' }, 0: { index: '0' } }).map((p) => p.index), [0, 1]);
  assert.deepEqual(playersIn(null), []);
});

test('knows competitive games on Android', () => {
  for (const name of ['com.tencent.ig', 'com.dts.freefireth', 'com.dts.freefiremax', 'com.pubg.imobile', 'com.garena.game.kgth', 'com.mobile.legends', 'com.riotgames.league.wildrift', 'com.activision.callofduty.shooter']) {
    assert.ok(isCompetitiveApp(name), name);
  }
  for (const name of ['app.lawnchair', 'com.android.settings', 'com.riotgames.mobile.leagueconnect', 'com.android.vending', 'com.supercell.clashofclans', '']) {
    assert.ok(!isCompetitiveApp(name), name);
  }
});
