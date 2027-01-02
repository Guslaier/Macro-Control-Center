// The door for an AI: who may come in, and what the protocol answers. Without the app behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMcp } = require('../electron/mcp.cjs');
const { TOOLS } = require('../electron/mcpTools.cjs');

// Every test has its own port, because fetch keeps old connections to an address
let port = 47850;
const createStore = () => {
  const data = { macro_control_ai_port: String(port++) };
  return { data, get: (k) => data[k] ?? null, set: (k, v) => { data[k] = v; } };
};
async function open(callPage = async (name, args) => ({ content: [{ type: 'text', text: JSON.stringify({ name, args }) }] })) {
  const store = createStore();
  const mcp = createMcp({ store, version: '1.0.0', callPage });
  const { url, token } = await mcp.set(true);
  const post = (body, headers = {}) => fetch(url, {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }
  });
  const ask = async (method, params, headers) => (await post({ jsonrpc: '2.0', id: 1, method, params }, headers)).json();
  return { store, mcp, url, token, post, ask };
}
/** fetch does not allow another Host header */
const raw = (url, headers) => new Promise((resolve, reject) => {
  const { port } = new URL(url);
  http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end('{}');
});

test('it is off until somebody turns it on', async () => {
  const mcp = createMcp({ store: createStore(), version: '1', callPage: async () => ({}) });
  await mcp.start();
  assert.equal(mcp.status().isOn, false);
  assert.equal(mcp.status().isListening, false);
  assert.equal(mcp.status().token, '');
});

test('nobody comes in without the secret, from a web page, or under another name', async () => {
  const { mcp, url, token, post } = await open();
  try {
    assert.equal((await post({}, { Authorization: '' })).status, 401);
    assert.equal((await post({}, { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal(await raw(url, { Authorization: `Bearer ${token}`, Origin: 'https://example.com' }), 403);
    assert.equal(await raw(url, { Authorization: `Bearer ${token}`, Host: 'example.com' }), 403);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).status, 405);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const before = mcp.status().token;
    assert.equal(mcp.status().isRenewed, false);
    assert.notEqual(mcp.newToken().token, before);
    assert.equal(mcp.status().isRenewed, true, 'so that an old entry is removed first');
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401, 'the old secret is worth nothing');
  } finally { mcp.close(); }
});

test('speaks the protocol', async () => {
  const { mcp, post, ask } = await open();
  try {
    const hello = await ask('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
    assert.equal(hello.result.protocolVersion, '2025-03-26');
    assert.ok(hello.result.instructions.includes('how_to'));
    assert.equal((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.deepEqual((await ask('ping')).result, {});
    assert.equal((await ask('nonsense')).error.code, -32601);
    assert.equal((await (await post('{not json')).json()).error.code, -32700);
    assert.equal((await post('x'.repeat(5 * 1024 * 1024)).then((r) => r.status, () => 413)), 413);
    const { tools } = (await ask('tools/list')).result;
    assert.equal(tools.length, TOOLS.length);
    for (const tool of tools) {
      assert.ok(tool.description.length > 20, tool.name);
      assert.equal(tool.inputSchema.type, 'object');
      tool.inputSchema.required.forEach((name) => assert.ok(tool.inputSchema.properties[name], `${tool.name}: ${name}`));
    }
  } finally { mcp.close(); }
});

test('the tools are described in a way that the AIs of all companies take', () => {
  const known = ['type', 'description', 'properties', 'items', 'required', 'enum'];
  const check = (schema, at) => {
    assert.ok(['object', 'array', 'string', 'number', 'integer', 'boolean'].includes(schema.type), `${at}: type ${schema.type}`);
    assert.deepEqual(Object.keys(schema).filter((k) => !known.includes(k)), [], `${at}: only what everybody knows`);
    if (schema.type === 'array') check(schema.items, `${at}[]`);
    if (schema.type !== 'object') return;
    const names = Object.keys(schema.properties);
    assert.ok(names.length || !at.includes('.'), `${at}: says what is in it`);
    for (const name of schema.required || []) assert.ok(names.includes(name), `${at}: ${name} is required but not there`);
    for (const name of names) check(schema.properties[name], `${at}.${name}`);
  };
  for (const tool of TOOLS) {
    assert.match(tool.name, /^[a-z_]{1,40}$/);
    check(tool.inputSchema, tool.name);
  }
  assert.ok(!/claude|anthropic|openai|gemini/i.test(JSON.stringify(TOOLS)));
});

test('passes tools on, as an answer or as a stream', async () => {
  const seen = [];
  const { mcp, post, ask } = await open(async (name, args) => {
    seen.push([name, args]);
    if (name === 'stop') throw new Error('broken');
    return { content: [{ type: 'text', text: 'fine' }] };
  });
  try {
    assert.equal((await ask('tools/call', { name: 'look', arguments: { grid: true } })).result.content[0].text, 'fine');
    assert.deepEqual(seen, [['look', { grid: true }]]);
    assert.ok(mcp.status().lastUsedAt > 0);
    assert.match((await ask('tools/call', { name: 'how_to' })).result.content[0].text, /LIVE/);
    assert.equal(seen.length, 1, 'the guide needs no app');
    assert.equal((await ask('tools/call', { name: 'format_disk' })).result.isError, true);
    const broken = (await ask('tools/call', { name: 'stop' })).result;
    assert.deepEqual([broken.isError, broken.content[0].text], [true, 'broken']);
    const stream = await post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'look' } }, { Accept: 'application/json, text/event-stream' });
    assert.match(stream.headers.get('content-type'), /event-stream/);
    const message = /data: (.*)\n/.exec(await stream.text())[1];
    assert.equal(JSON.parse(message).id, 7);
  } finally { mcp.close(); }
});

test('two apps do not get in each other\'s way, and it remembers its port', async () => {
  const [a, b] = [await open(), await open()];
  try {
    assert.notEqual(a.url, b.url);
    await b.mcp.set(false);
    await assert.rejects(b.post({}));
    assert.equal((await b.mcp.set(true)).url, b.url);
  } finally { a.mcp.close(); b.mcp.close(); }
});
