// Tells Antigravity where this app is. Only runs when the user presses the button for it.
// Its app, its IDE and its command line program all read the same file, so that one is changed and nothing is started.
const fs = require('fs');
const path = require('path');
const { NAME } = require('./claude.cjs');
const { t } = require('./language.cjs');

const isFolder = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch (e) { return false; } };
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The file with its MCP servers, whether it is there yet or not. Null without Antigravity on this PC. */
function findAntigravity(env = process.env) {
  if (!env.USERPROFILE) return null;
  const home = path.join(env.USERPROFILE, '.gemini'); // also used by other programs of that company
  let names = [];
  try { names = fs.readdirSync(home); } catch (e) { /* not there */ }
  const isHere = names.some((name) => (name === 'config' || /^antigravity/i.test(name)) && isFolder(path.join(home, name)));
  return isHere ? path.join(home, 'config', 'mcp_config.json') : null;
}

/** Adds this app for all folders, in place of an older entry. Answers { success } or { success: false, error }. */
function connectAntigravity({ url, token }, env = process.env) {
  const found = findAntigravity(env);
  if (!found) return { success: false, error: t('Antigravity was not found on this PC. If it is somewhere else, copy the JSON and paste it there.') };
  try {
    const file = fs.existsSync(found) ? fs.realpathSync(found) : found; // it may be a link to another place
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim() : '';
    let all = {};
    try { all = text ? JSON.parse(text) : {}; } catch (e) { all = null; }
    if (!isObject(all) || (all.mcpServers !== undefined && !isObject(all.mcpServers))) {
      return { success: false, error: `${t('The MCP settings of Antigravity cannot be read. Nothing was changed.')} ${file}` };
    }
    // What the user set for this app there stays, such as tools that are turned off
    const { url: oldUrl, disabled, ...kept } = isObject(all.mcpServers?.[NAME]) ? all.mcpServers[NAME] : {};
    const entry = { ...kept, serverUrl: url, headers: { ...(isObject(kept.headers) ? kept.headers : {}), Authorization: `Bearer ${token}` } };
    const next = JSON.stringify({ ...all, mcpServers: { ...all.mcpServers, [NAME]: entry } }, null, 2);
    // In one step, so that the file is never half written
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, `${next}\n`);
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = { connectAntigravity, findAntigravity };
