// Bringing the game to the front after the user allowed a run. The helper program is a stand-in, so no window moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const require = createRequire(import.meta.url);

/** The finder with a helper that answers "to-front" with these results, one after the other */
function finderWith(answers) {
  const seen = [];
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    child.stdin.on('data', (data) => {
      for (const line of String(data).trim().split('\n')) {
        const { id, cmd, process } = JSON.parse(line);
        seen.push(`${cmd} ${process}`);
        child.stdout.write(`${JSON.stringify({ id, ok: true, result: { isFront: answers.shift() } })}\n`);
      }
    });
    return child;
  };
  const load = Module._load;
  const file = require.resolve('../electron/finder.cjs');
  delete require.cache[file];
  Module._load = (name, ...rest) => {
    if (name === 'electron') return { ipcMain: { handle() {}, on() {} } };
    if (/^(node:)?child_process$/.test(name)) return { ...load(name, ...rest), spawn };
    return load(name, ...rest);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tofront-'));
  try {
    const { createFinder } = require(file);
    const finder = createFinder({ imagesDir: path.join(dir, 'images'), recordingsDir: path.join(dir, 'recordings'), isOwnProcess: () => false, stepBack: () => seen.push('step back'), getSource: () => ({}) });
    return { finder, seen, dir };
  } finally {
    Module._load = load;
  }
}
const toFront = async (answers) => {
  const { finder, seen, dir } = finderWith(answers);
  try {
    return { result: await finder.commands.toFront({ process: 'game' }), seen };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const skip = process.platform !== 'win32' && 'needs Windows';

test('the app stays where it is when Windows lets the game come to the front', { skip }, async () => {
  const { result, seen } = await toFront([true]);
  assert.deepEqual(result, { isFront: true, steppedBack: false });
  assert.deepEqual(seen, ['to-front game']);
});

test('when Windows refuses, the app steps back and asks again', { skip }, async () => {
  const { result, seen } = await toFront([false, true]);
  assert.deepEqual(result, { isFront: true, steppedBack: true });
  assert.deepEqual(seen, ['to-front game', 'step back', 'to-front game']);
});

test('and it says so when that did not help either', { skip }, async () => {
  assert.deepEqual((await toFront([false, false])).result, { isFront: false, steppedBack: true });
});

test('the screen is asked for each time, not once by a thread that may end', () => {
  const eyes = fs.readFileSync(path.join(import.meta.dirname, '../electron/bin/Eyes.cs'), 'utf8');
  assert.doesNotMatch(eyes, /static\s+(readonly\s+)?IntPtr\s+\w+\s*=\s*GetDC/);
  assert.match(eyes, /ReleaseDC\(IntPtr\.Zero, screen\)/);
});
