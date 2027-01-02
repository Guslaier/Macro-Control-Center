// Connecting Claude Code with one press: where it is looked for, and what it is told. With a made-up
// claude.cmd in an empty folder, so the real one and its settings are never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { connectClaude, findClaude } = createRequire(import.meta.url)('../electron/claude.cjs');
const skip = process.platform !== 'win32';
const link = { url: 'http://127.0.0.1:47800/mcp', token: 'a-secret_123' };

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc claude '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, PATH: path.join(dir, 'bin'), USERPROFILE: dir, APPDATA: path.join(dir, 'Roaming'), LOCALAPPDATA: path.join(dir, 'Local') };
  const put = (file, text = '', at = 0) => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    if (at) fs.utimesSync(full, at, at);
    return full;
  };
  return { dir, env, put };
}

test('Claude Code is found in a terminal, and otherwise inside of its desktop app', { skip }, (t) => {
  const { env, put } = home(t);
  assert.equal(findClaude(env), null);
  put('Local/Claude-Data/claude_x/claude-code/2.1.9/aa/claude.exe', '', 1000);
  const newest = put('Local/Claude-Data/claude_x/claude-code/2.1.10/bb/claude.exe', '', 2000);
  put('Local/Packages/Other_x/LocalCache/Roaming/Claude/claude-code/9/claude.exe', '', 3000);
  assert.equal(findClaude(env), newest, 'the newest one, and only from Claude itself');
  const store = put('Local/Packages/Claude_x/LocalCache/Roaming/Claude/claude-code/3/claude.exe', '', 4000);
  assert.equal(findClaude(env), store);
  const npm = put('Roaming/npm/claude.cmd');
  assert.equal(findClaude(env), npm);
  const inPath = put('bin/claude.exe');
  assert.equal(findClaude(env), inPath);
});

test('it is added for all folders, in place of an older entry', { skip }, async (t) => {
  const { dir, env, put } = home(t);
  put('bin/claude.cmd', `@echo off\r\necho %*>>"${path.join(dir, 'calls.txt')}"\r\nif "%~2"=="remove" exit /b 1\r\nexit /b 0\r\n`);
  assert.deepEqual(await connectClaude(link, env), { success: true });
  const calls = fs.readFileSync(path.join(dir, 'calls.txt'), 'utf8').trim().split(/\r?\n/).map((l) => l.trim().replaceAll('"', ''));
  assert.deepEqual(calls, [
    'mcp remove --scope user macro-control',
    `mcp add --scope user --transport http macro-control ${link.url} --header Authorization: Bearer ${link.token}`
  ]);
});

test('what went wrong is said, without the secret', { skip }, async (t) => {
  const { env, put } = home(t);
  assert.match((await connectClaude(link, env)).error, /was not found/);
  put('bin/claude.cmd', '@echo off\r\necho Cannot save %* 1>&2\r\nexit /b 1\r\n');
  const { success, error } = await connectClaude(link, env);
  assert.equal(success, false);
  assert.match(error, /^Cannot save/);
  assert.ok(!error.includes(link.token), error);
});
