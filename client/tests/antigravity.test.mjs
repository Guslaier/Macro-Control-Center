// Connecting Antigravity with one press. Always in an empty folder, so the real settings are never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { connectAntigravity, findAntigravity } = createRequire(import.meta.url)('../electron/antigravity.cjs');
const link = { url: 'http://127.0.0.1:47800/mcp', token: 'a-secret_123' };
const ours = { serverUrl: link.url, headers: { Authorization: `Bearer ${link.token}` } };

function home(t, ...folders) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcc agy '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of folders) fs.mkdirSync(path.join(dir, '.gemini', name), { recursive: true });
  const file = path.join(dir, '.gemini', 'config', 'mcp_config.json');
  return { env: { USERPROFILE: dir }, file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')), names: () => fs.readdirSync(path.dirname(file)) };
}

test('it is only looked for where it keeps its settings', (t) => {
  assert.equal(findAntigravity({}), null);
  const none = home(t);
  assert.equal(findAntigravity(none.env), null);
  assert.match(connectAntigravity(link, none.env).error, /was not found/);
  const other = home(t, 'tmp');
  assert.equal(findAntigravity(other.env), null, 'another program of that company');
  assert.ok(!fs.existsSync(other.file));
  const ide = home(t, 'antigravity-ide');
  assert.equal(findAntigravity(ide.env), ide.file);
});

test('a missing and an empty file are both filled', (t) => {
  const missing = home(t, 'antigravity');
  assert.deepEqual(connectAntigravity(link, missing.env), { success: true });
  assert.deepEqual(missing.read(), { mcpServers: { 'macro-control': ours } });
  const empty = home(t, 'config');
  fs.writeFileSync(empty.file, '');
  assert.deepEqual(connectAntigravity(link, empty.env), { success: true });
  assert.deepEqual(empty.read(), { mcpServers: { 'macro-control': ours } });
  assert.deepEqual(empty.names(), ['mcp_config.json'], 'nothing else is left there');
});

test('other servers and settings stay, and an old entry is replaced', (t) => {
  const { env, file, read } = home(t, 'config');
  const other = { command: 'npx', args: ['-y', 'something'], env: { KEY: '1' } };
  const old = { url: 'http://127.0.0.1:1/mcp', serverUrl: 'http://127.0.0.1:2/mcp', disabled: true, disabledTools: ['run_flow'], headers: { Authorization: 'Bearer old', 'X-Mine': '1' } };
  fs.writeFileSync(file, `\uFEFF${JSON.stringify({ more: 1, mcpServers: { other, 'macro-control': old } })}`);
  assert.deepEqual(connectAntigravity(link, env), { success: true });
  assert.deepEqual(read(), { more: 1, mcpServers: { other, 'macro-control': { disabledTools: ['run_flow'], serverUrl: link.url, headers: { Authorization: `Bearer ${link.token}`, 'X-Mine': '1' } } } });
});

test('a file that cannot be read stays as it is', (t) => {
  const { env, file, names } = home(t, 'config');
  for (const text of ['{ "mcpServers": { // mine\n } }', '[]', '{"mcpServers":[]}', '"text"']) {
    fs.writeFileSync(file, text);
    const { success, error } = connectAntigravity(link, env);
    assert.equal(success, false);
    assert.match(error, /Nothing was changed/);
    assert.ok(!error.includes(link.token));
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
  assert.deepEqual(names(), ['mcp_config.json']);
});
