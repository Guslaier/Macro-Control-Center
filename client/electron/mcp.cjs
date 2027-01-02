// Lets an AI program on this PC help: it can look at one window, build flows and macros, and ask for
// a test run. It speaks the Model Context Protocol (streamable HTTP, without sessions).
//
// What keeps it safe:
//  - it is off until the user turns it on, and only listens on this PC (127.0.0.1)
//  - every request needs the secret token, and web pages are refused by their Origin
//  - the tools run in the app's own page, see src/services/aiTools.js: only the window that was chosen,
//    and nothing is pressed before the user allows that run
const crypto = require('crypto');
const http = require('http');
const { GUIDE, INSTRUCTIONS, TOOLS } = require('./mcpTools.cjs');

const HOST = '127.0.0.1';
const FIRST_PORT = 47800;
const PORTS = 10;
const MAX_BODY = 4 * 1024 * 1024;
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST = '2025-06-18';
const CALL_TIMEOUT_MS = 240000; // a run has to be allowed first, and then takes up to a minute
const KEEP_ALIVE_MS = 8000;
const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

const KEYS = { isOn: 'macro_control_ai_on', token: 'macro_control_ai_token', port: 'macro_control_ai_port', isRenewed: 'macro_control_ai_renewed' };
const text = (value) => ({ content: [{ type: 'text', text: value }] });
const fail = (message) => ({ ...text(message), isError: true });

/** `callPage(name, args)` resolves to the answer of a tool */
function createMcp({ store, version, callPage, onChange = () => {} }) {
  let server = null;
  let error = null;
  let lastUsedAt = 0;

  const token = () => {
    if (!store.get(KEYS.token)) store.set(KEYS.token, crypto.randomBytes(24).toString('base64url'));
    return store.get(KEYS.token);
  };
  const status = () => {
    const port = server?.address()?.port || Number(store.get(KEYS.port)) || FIRST_PORT;
    return { isOn: store.get(KEYS.isOn) === 'true', isListening: !!server?.listening, error, url: `http://${HOST}:${port}/mcp`, token: store.get(KEYS.isOn) === 'true' ? token() : '', isRenewed: store.get(KEYS.isRenewed) === 'true', lastUsedAt };
  };
  const changed = () => onChange(status());

  const isAllowed = (header) => {
    const given = Buffer.from(String(header || '').replace(/^Bearer /i, ''));
    const wanted = Buffer.from(token());
    return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
  };

  async function callTool({ name, arguments: args }) {
    const tool = TOOLS.find((x) => x.name === name);
    if (!tool) return fail(`There is no tool called "${name}".`);
    lastUsedAt = Date.now();
    changed();
    if (name === 'how_to') return text(GUIDE);
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(fail('The app did not answer in time.')), CALL_TIMEOUT_MS); });
    try {
      return await Promise.race([callPage(name, args && typeof args === 'object' ? args : {}), late]);
    } catch (err) {
      return fail(err.message);
    } finally {
      clearTimeout(timer);
      lastUsedAt = Date.now();
      changed();
    }
  }

  /** The result of a request, or null for something that is only a notice */
  async function handle({ id, method, params = {} }) {
    if (id === undefined || id === null) return null;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : LATEST,
          capabilities: { tools: {} },
          serverInfo: { name: 'macro-control-center', version },
          instructions: INSTRUCTIONS
        });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS });
      case 'tools/call': return ok(await callTool(params));
      default: return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method: ${method}` } };
    }
  }

  function onRequest(req, res) {
    const end = (code, body, headers = {}) => {
      res.writeHead(code, { 'Cache-Control': 'no-store', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const port = req.socket.localPort;
    if (![`${HOST}:${port}`, `localhost:${port}`].includes(req.headers.host) || (req.headers.origin && !LOCAL_ORIGIN.test(req.headers.origin))) return end(403);
    if (!isAllowed(req.headers.authorization)) return end(401, { error: 'The token is missing or wrong.' });
    if (new URL(req.url, 'http://x').pathname !== '/mcp') return end(404);
    if (req.method !== 'POST') return end(405, null, { Allow: 'POST' });

    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size <= MAX_BODY) parts.push(part);
      else parts.length = 0; // nothing of it is kept
    });
    req.on('end', async () => {
      if (size > MAX_BODY) return end(413);
      let message;
      try { message = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) {
        return end(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not JSON.' } });
      }
      const list = (Array.isArray(message) ? message : [message]).filter((m) => m && typeof m === 'object').slice(0, 20);
      // Something that takes long answers as a stream. Otherwise the other side may give up waiting.
      const isLong = list.some((m) => m.method === 'tools/call') && /text\/event-stream/.test(req.headers.accept || '');
      let timer = null;
      if (isLong) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        res.write(': working\n\n');
        timer = setInterval(() => res.write(': working\n\n'), KEEP_ALIVE_MS);
      }
      const answers = (await Promise.all(list.map(handle))).filter(Boolean);
      clearInterval(timer);
      if (isLong) {
        answers.forEach((a) => res.write(`event: message\ndata: ${JSON.stringify(a)}\n\n`));
        res.end();
      } else if (!answers.length) end(202);
      else end(200, Array.isArray(message) ? answers : answers[0]);
      return undefined;
    });
    return undefined;
  }

  const listen = (port) => new Promise((resolve, reject) => {
    const s = http.createServer(onRequest);
    s.requestTimeout = 0;
    s.once('error', reject);
    s.listen(port, HOST, () => resolve(s));
  });

  function close() {
    server?.close();
    server?.closeAllConnections();
    server = null;
  }

  async function open() {
    close();
    error = null;
    // The port is part of what the user gave to the AI program, so it stays the same if possible
    const wanted = Number(store.get(KEYS.port)) || FIRST_PORT;
    const ports = [...new Set([wanted, ...Array.from({ length: PORTS }, (_, i) => FIRST_PORT + i)])];
    for (const port of ports) {
      try {
        server = await listen(port);
        store.set(KEYS.port, String(port));
        return;
      } catch (err) {
        error = err.message;
      }
    }
  }

  return {
    status,
    async start() {
      if (store.get(KEYS.isOn) === 'true') await open();
      changed();
    },
    async set(isOn) {
      store.set(KEYS.isOn, isOn ? 'true' : 'false');
      if (isOn) await open();
      else close();
      changed();
      return status();
    },
    newToken() {
      store.set(KEYS.token, crypto.randomBytes(24).toString('base64url'));
      store.set(KEYS.isRenewed, 'true');
      changed();
      return status();
    },
    close
  };
}

module.exports = { createMcp };
