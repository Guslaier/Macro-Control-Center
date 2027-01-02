// Runs the real ScreenFinder.exe on drawn screens. It never looks at the real screen.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { buttonBox, drawWindow, iconBox } from './helpers/screens.mjs';

const EXE = path.join(import.meta.dirname, '../electron/bin/ScreenFinder.exe');
const skip = process.platform !== 'win32' && 'needs Windows';
let dir, child, nextId = 1;
const waiting = new Map();

const save = (name, canvas) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, canvas.png());
  return file;
};
const ask = (cmd, fields = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  waiting.set(id, { resolve, reject });
  child.stdin.write(`${JSON.stringify({ id, cmd, ...fields })}\n`);
});
let screens = 0;
const show = (options) => ask('test-frame', { file: save(`screen${screens++}.png`, drawWindow(options)) });
const grow = (box, by = 4) => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });
const looks = {};
const button = (n) => (looks[`b${n}`] ??= [{ file: save(`b${n}.png`, drawWindow().crop(grow(buttonBox(n)))), dpi: 96 }]);
const icon = (n) => (looks[`i${n}`] ??= [{ file: save(`i${n}.png`, drawWindow().crop(iconBox(n))), dpi: 96 }]);
// The distance between two pictures is measured in widths of the first one
const beside = (n) => {
  const first = grow(buttonBox(n));
  return { dx: (iconBox(n).x - first.x) / first.w, dy: (iconBox(n).y - first.y) / first.w };
};
const find = (rules, more = {}) => ask('find', { process: 'game', rules, ...more });

before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finder-'));
  child = spawn(EXE, ['--test-frame', save('first.png', drawWindow()), '--process', 'Game'], { windowsHide: true });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const { id, ok, result, error, detail } = JSON.parse(line);
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (ok) resolve(result);
    else reject(Object.assign(new Error(detail || error), { code: error }));
  });
});
after(() => {
  child?.kill();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('every button is found at its own place, also in a dark theme', { skip }, async () => {
  for (const dark of [false, true]) {
    await show({ dark });
    for (let n = 0; n < 20; n++) {
      const { met, spot, scores } = await find([{ looks: button(n) }]);
      const want = grow(buttonBox(n));
      assert.ok(met && Math.abs(spot.x - want.x) <= 1 && Math.abs(spot.y - want.y) <= 1, `button ${n}, dark ${dark}: ${JSON.stringify({ spot, scores })}`);
    }
  }
});

test('a missing button is not mistaken for another one', { skip }, async () => {
  for (const n of [0, 7, 13, 19]) {
    await show({ without: [n] });
    const { met, spot } = await find([{ looks: button(n) }]);
    assert.deepEqual([met, spot], [false, null], `button ${n}`);
    assert.equal((await find([{ looks: button(n), not: true }])).met, true);
  }
});

test('AND needs both pictures, side by side in the usual way', { skip }, async () => {
  const both = (n, other = n) => [{ looks: button(n) }, { looks: icon(other), near: beside(n) }];
  await show();
  assert.equal((await find(both(3))).met, true);
  assert.equal((await find(both(3, 8))).met, false, 'the other icon is on screen, but not next to the button');
  assert.equal((await find([{ looks: button(3) }, { looks: icon(8) }])).met, true, 'anywhere is enough when not marked as near');
  assert.equal((await find(both(3, 8), { match: 'any' })).met, true);
  await show({ withoutIcon: [3] });
  assert.equal((await find(both(3))).met, false);
  assert.equal((await find([{ looks: button(3) }, { looks: icon(3), near: beside(3), not: true }])).met, true);
});

test('color only matters when asked', { skip }, async () => {
  await show({ tint: [255, 205, 150] });
  assert.equal((await find([{ looks: button(5) }])).met, true);
  assert.equal((await find([{ looks: button(5), color: true }])).met, false);
  await show();
  assert.equal((await find([{ looks: button(5), color: true }])).met, true);
});

test('searching a part of the window, and checking one spot again', { skip }, async () => {
  await show();
  const left = { x: 0, y: 0, w: 0.5, h: 1 };
  assert.equal((await find([{ looks: button(1) }], { area: left })).met, true);
  assert.equal((await find([{ looks: button(4) }], { area: left })).met, false);
  const { spot } = await find([{ looks: button(9) }]);
  assert.deepEqual((await find([{ looks: button(9) }], { at: { ...spot, reach: 3 } })).spot, spot);
  await show({ without: [9] });
  assert.equal((await find([{ looks: button(9), min: 0.75 }], { at: { ...spot, reach: 3 } })).met, false);
});

test('it only looks while the chosen program is in front', { skip }, async () => {
  await ask('test-front', { process: 'chrome' });
  await assert.rejects(find([{ looks: button(1) }]), { code: 'NOT_FRONT' });
  assert.equal((await ask('to-front', { process: 'game' })).isFront, true);
  assert.equal((await find([{ looks: button(1) }])).met, true);
});

test('another screen scale is reported, found once, and can be kept as a new look', { skip }, async () => {
  await show({ scale: 2 });
  await ask('test-dpi', { dpi: 192 });
  await assert.rejects(find([{ looks: icon(6) }]), { code: 'OTHER_SIZE' });

  await ask('freeze', { file: path.join(dir, 'frozen.png') });
  const { isKnownSize, matches } = await ask('locate', { looks: icon(6), min: 0.9 });
  const want = iconBox(6, 2);
  assert.equal(isKnownSize, false);
  assert.ok(Math.abs(matches[0].x - want.x) <= 3 && Math.abs(matches[0].y - want.y) <= 3 && Math.abs(matches[0].scale - 2) < 0.05, JSON.stringify(matches[0]));

  const file = path.join(dir, 'kept.png');
  const { dpi } = await ask('crop', { ...matches[0], file });
  assert.equal((await find([{ looks: [...icon(6), { file, dpi }] }])).met, true);
  assert.equal((await find([{ looks: [{ file, dpi }] }], { frozen: true, process: '' })).met, true, 'the test button works on the frozen window');
  await ask('test-dpi', { dpi: 96 });
});

test('a picture grows and shrinks with the window, without capturing it again', { skip }, async () => {
  const plain = drawWindow();
  const first = button(5)[0];
  const look = { ...first, winW: plain.w, winH: plain.h };
  for (const scale of [2, 1]) { // the drawn window only knows whole sizes
    await show({ scale });
    const want = grow(buttonBox(5));
    for (let again = 0; again < 2; again++) {
      const { met, spot, scores } = await find([{ looks: [look], min: 0.8 }]);
      assert.ok(met && Math.abs(spot.x - want.x * scale) <= 3 && Math.abs(spot.y - want.y * scale) <= 3, `× ${scale}: ${JSON.stringify({ spot, scores })}`);
    }
    await show({ scale, without: [5] });
    assert.equal((await find([{ looks: [look], min: 0.8 }])).met, false, `not there × ${scale}`);
  }
});

test('pictures that cannot work are refused', { skip }, async () => {
  await show();
  await ask('freeze', { file: path.join(dir, 'frozen.png') });
  await assert.rejects(ask('crop', { x: 5, y: 5, w: 15, h: 15, file: path.join(dir, 'x.png') }), { code: 'PLAIN' });
  await assert.rejects(ask('crop', { x: 30, y: 30, w: 5, h: 5, file: path.join(dir, 'x.png') }), { code: 'TOO_SMALL' });
  await assert.rejects(find([{ looks: [{ file: path.join(dir, 'missing.png'), dpi: 96 }] }]), { code: 'BAD_PICTURE' });
  await assert.rejects(ask('nonsense'), { code: 'UNKNOWN' });
});
