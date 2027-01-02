// Finds Claude Code on this PC and tells it where this app is. Only runs when the user presses the button for it.
// The desktop app of Claude brings its own copy, which a terminal does not know, so a command to copy is not enough.
const fs = require('fs');
const path = require('path');
const { exec, execFile } = require('child_process');
const { t } = require('./language.cjs');

const NAME = 'macro-control';
const TIMEOUT_MS = 30000;
const DEPTH = 5; // of the folders in which the desktop app keeps its copies

const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch (e) { return false; } };
const foldersIn = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)); } catch (e) { return []; } };

function copiesIn(dir, depth = DEPTH) {
  const exe = path.join(dir, 'claude.exe');
  if (isFile(exe)) return [exe];
  return depth ? foldersIn(dir).flatMap((d) => copiesIn(d, depth - 1)) : [];
}

/** The program to start, or null. What a terminal would start comes first. */
function findClaude(env = process.env) {
  const { LOCALAPPDATA: local = '', APPDATA: roaming = '', USERPROFILE: home = '' } = env;
  const folders = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  if (home) folders.push(path.join(home, '.local', 'bin'));
  if (roaming) folders.push(path.join(roaming, 'npm'));
  const known = folders.flatMap((d) => [path.join(d, 'claude.exe'), path.join(d, 'claude.cmd')]).find(isFile);
  if (known) return known;

  const apps = [];
  if (roaming) apps.push(path.join(roaming, 'Claude', 'claude-code'));
  if (local) {
    apps.push(...foldersIn(path.join(local, 'Claude-Data')).map((d) => path.join(d, 'claude-code')));
    apps.push(...foldersIn(path.join(local, 'Packages')).filter((d) => /^Claude_/i.test(path.basename(d))).map((d) => path.join(d, 'LocalCache', 'Roaming', 'Claude', 'claude-code')));
  }
  const copies = apps.flatMap((d) => copiesIn(d)).map((file) => ({ file, at: fs.statSync(file).mtimeMs }));
  return copies.sort((a, b) => b.at - a.at)[0]?.file || null;
}

function start(exe, args, env) {
  const options = { env, cwd: env.USERPROFILE || undefined, windowsHide: true, timeout: TIMEOUT_MS };
  return new Promise((resolve) => {
    const done = (err, stdout, stderr) => resolve({ isOk: !err, text: `${stderr}\n${stdout}`.trim() || err?.message || '' });
    // Windows only starts .cmd files through its shell, which takes one line of text
    if (/\.cmd$/i.test(exe)) exec([exe, ...args].map((text) => `"${text}"`).join(' '), options, done);
    else execFile(exe, args, options, done);
  });
}

/** Adds this app for all folders, in place of an older entry. Answers { success } or { success: false, error }. */
async function connectClaude({ url, token }, env = process.env) {
  const exe = findClaude(env);
  if (!exe) return { success: false, error: t('Claude Code was not found on this PC. If it is somewhere else, copy the command and run it there.') };
  // Without this an entry with an old secret would stay. It fails when there is none, which is fine.
  await start(exe, ['mcp', 'remove', '--scope', 'user', NAME], env);
  const { isOk, text } = await start(exe, ['mcp', 'add', '--scope', 'user', '--transport', 'http', NAME, url, '--header', `Authorization: Bearer ${token}`], env);
  return isOk ? { success: true } : { success: false, error: text.split(token).join('…').split('\n')[0].slice(0, 200) };
}

module.exports = { NAME, connectClaude, findClaude };
