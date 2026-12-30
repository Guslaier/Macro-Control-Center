// Finds the MuMu player on this PC and says what is going on in it, through MuMuManager.exe, the
// command line tool that MuMu brings along.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const UNINSTALL = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const TIMEOUT_MS = 8000;

// Competitive games on Android. The app does not play these, see COMPETITIVE_GAMES in finder.cjs.
const COMPETITIVE_APPS = new RegExp([
  'pubg', '^com\\.tencent\\.ig$', 'freefire', 'callofduty', 'codm', '^com\\.garena\\.game\\.kg', 'mobile\\.legends', 'mobilelegends',
  'sgame', 'wildrift', 'teamfighttactics', 'valorant', 'codev', 'fortnite', 'apexlegends', 'brawlstars', 'clashroyale', 'standoff2',
  'criticalops', 'bloodstrike', 'farlight', 'arenabreakout', '^com\\.proximabeta\\.mf\\.', 'deltaforce', 'rainbowsix', 'rocketleague', 'overwatch'
].join('|'), 'i');

const run = (exe, args) => new Promise((resolve) => {
  execFile(exe, args, { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout)));
});
const toJson = (text) => { try { return JSON.parse(text); } catch (e) { return null; } };

/** From the answer of `reg query`: the folders MuMu may be in */
function foldersIn(text) {
  return [...text.matchAll(/^\s+InstallLocation\s+REG_\w+\s+(.+?)\s*$/gm)].map((m) => m[1].replace(/^"|"$/g, ''));
}

/** `info -v all` answers one player as it is, and several by their number */
function playersIn(info) {
  if (!info || typeof info !== 'object') return [];
  const list = info.index !== undefined ? [info] : Object.values(info);
  return list.filter((p) => p && typeof p === 'object' && p.index !== undefined).map((p) => ({
    index: Number(p.index),
    name: String(p.name || `Player ${p.index}`),
    isRunning: !!p.is_android_started,
    window: parseInt(p.main_wnd, 16) || 0,
    screen: parseInt(p.render_wnd, 16) || 0
  })).sort((a, b) => a.index - b.index);
}

function createMuMu({ getChosen }) {
  let place = null; // { root, manager }
  let current = 0;  // the player in use

  async function find() {
    if (place && fs.existsSync(place.manager)) return place;
    place = null;
    const answers = await Promise.all(['/reg:64', '/reg:32'].map((view) => run('reg.exe', ['query', UNINSTALL, '/s', '/f', 'MuMuPlayer', '/d', view])));
    for (const root of answers.flatMap(foldersIn)) {
      const manager = ['nx_main', 'shell'].map((dir) => path.join(root, dir, 'MuMuManager.exe')).find((file) => fs.existsSync(file));
      if (manager) {
        place = { root, manager };
        break;
      }
    }
    return place;
  }

  /** The chosen player, or the first one that is open when none was chosen */
  function pick(players) {
    const saved = getChosen();
    const chosen = saved === null || saved === undefined || saved === '' ? null : players.find((p) => p.index === Number(saved));
    return chosen || players.find((p) => p.isRunning) || players[0] || null;
  }

  async function list() {
    const found = await find();
    if (!found) return { isInstalled: false, players: [], current: null };
    const players = playersIn(toJson(await run(found.manager, ['info', '-v', 'all'])));
    const player = pick(players);
    if (player) current = player.index;
    return { isInstalled: true, players, current: player };
  }

  /** The name of the Android app in front, '' when that cannot be told */
  async function appInFront(index) {
    const found = await find();
    if (!found) return '';
    const answer = toJson(await run(found.manager, ['control', '-v', String(index), 'app', 'info', '-i']));
    return typeof answer?.active === 'string' ? answer.active : '';
  }

  return {
    list,
    /** Everything needed to work in the player: { player, app } */
    async look() {
      const { isInstalled, current: player } = await list();
      if (!isInstalled || !player?.isRunning) return { player: null, app: '', root: '' };
      return { player, app: await appInFront(player.index), root: place.root };
    },
    appInFront: () => appInFront(current),
    /** For ScreenFinder.exe. Quick, because it is needed for every look. */
    async source() {
      if (!place) await list();
      return place ? { via: 'mumu', root: place.root, player: current } : { via: 'mumu', root: '', player: 0 };
    }
  };
}

const isCompetitiveApp = (name) => COMPETITIVE_APPS.test(name);

module.exports = { createMuMu, foldersIn, playersIn, isCompetitiveApp };
