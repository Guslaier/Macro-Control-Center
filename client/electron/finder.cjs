// Everything a flow needs from the screen: runs ScreenFinder.exe, keeps the captured pictures
// (as PNG files in the app's data folder, they never leave this PC), and opens the full-window
// picker where the user drags a frame around something.
const { BrowserWindow, ipcMain, screen } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { getWords, t } = require('./language.cjs');

const FINDER_EXE = path.join(__dirname, 'bin/ScreenFinder.exe');
const REQUEST_TIMEOUT_MS = 20000;
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
const PICTURE_ID = /^[a-f0-9]{16}$/;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Flows are for desktop programs and single-player games. They never look at or play these.
const COMPETITIVE_GAMES = /^(valorant|cs2$|csgo$|overwatch|r5apex|fortnite|league ?of ?legends|leagueclient|dota2$|rainbowsix|tslgame|cod$|cod2\d|modernwarfare|blackops|destiny2|marvel-win64|escapefromtarkov|rustclient|rocketleague)/i;

const MESSAGES = {
  NO_WINDOW: 'The window was not found. Open the program first.',
  MINIMIZED: 'The window is minimized. Open it again. Other windows may cover it.',
  NO_PLAYER: 'MuMu is not open. Start the MuMu player first.',
  NOT_FRONT: 'The window is not in front.',
  OTHER_SIZE: 'The screen scale or the MuMu resolution changed since the picture was captured. Press Test on the block and choose the right place once.',
  BAD_PICTURE: 'A picture of this flow is missing or damaged. Capture it again.',
  BAD_AREA: 'The search area is too small.',
  PLAIN: 'There is nothing to recognize here. Include an edge, an icon or some text. If the whole window is black, switch the game to borderless window.',
  TOO_SMALL: 'That is too small. Drag a larger frame.',
  BLOCKED: 'Flows do not work in competitive online games.',
  BUSY: 'Finish the open capture first.',
  MISSING: 'ScreenFinder.exe is missing from the app folder.',
  FAILED: 'The screen could not be read.'
};

const failure = (code, detail) => Object.assign(new Error(t(MESSAGES[code] || detail || MESSAGES.FAILED)), { code });

function createFinder({ imagesDir, isOwnProcess, hideOverlayFromCapture, returnToApp, getSource }) {
  let child = null;
  let nextId = 1;
  let isClosed = false;
  let isRunning = false; // a flow is running
  let picker = null;
  const waiting = new Map();
  const frozenFile = path.join(imagesDir, 'window.tmp');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.rmSync(frozenFile, { force: true });

  // --- ScreenFinder.exe ---
  function start() {
    if (!fs.existsSync(FINDER_EXE)) throw failure('MISSING');
    const mine = spawn(FINDER_EXE, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child = mine;
    readline.createInterface({ input: mine.stdout }).on('line', (line) => {
      let answer;
      try { answer = JSON.parse(line); } catch (e) { return; }
      const request = waiting.get(answer.id);
      if (!request) return;
      waiting.delete(answer.id);
      clearTimeout(request.timer);
      if (answer.ok) return request.resolve(answer.result);
      if (answer.detail) console.error('[Finder]', answer.detail);
      request.reject(failure(answer.error));
    });
    const gone = () => {
      if (child === mine) child = null; // the next request starts it again
      for (const [id, request] of waiting) {
        if (request.child !== mine) continue;
        waiting.delete(id);
        clearTimeout(request.timer);
        request.reject(failure('FAILED'));
      }
    };
    mine.on('exit', gone);
    mine.on('error', gone);
    mine.stdin.on('error', () => {});
  }

  function ask(cmd, fields = {}) {
    if (isClosed) return Promise.reject(failure('FAILED'));
    if (!child) start();
    const mine = child;
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(failure('FAILED'));
        try { mine.kill(); } catch (e) {}
      }, REQUEST_TIMEOUT_MS);
      waiting.set(id, { resolve, reject, timer, child: mine });
      mine.stdin.write(`${JSON.stringify({ id, cmd, ...fields })}\n`);
    });
  }

  // What every look at a window needs to know
  const lookAt = async (process) => {
    const source = await getSource();
    if (source.via === 'mumu') return { ...source, process: 'MuMu' };
    return { ...source, process: checkProcess(process) };
  };

  // A window that is covered or off the screen, and a MuMu player, get their picker in the middle
  function boundsFor(at, via) {
    const bounds = screen.screenToDipRect(null, { x: at.x, y: at.y, width: at.w, height: at.h });
    const { workArea: a } = screen.getDisplayMatching(bounds);
    const isInside = bounds.x >= a.x && bounds.y >= a.y && bounds.x + bounds.width <= a.x + a.width && bounds.y + bounds.height <= a.y + a.height;
    if (!via || (via === 'window' && isInside)) return bounds;
    const fit = Math.min(1, (a.width - 40) / bounds.width, (a.height - 40) / bounds.height);
    const width = Math.round(bounds.width * fit);
    const height = Math.round(bounds.height * fit);
    return { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2), width, height };
  }

  function checkProcess(name) {
    if (typeof name !== 'string' || !name || isOwnProcess(name)) throw failure('NO_WINDOW');
    if (COMPETITIVE_GAMES.test(name)) throw failure('BLOCKED');
    return name;
  }

  // --- Pictures ---
  // Ids can come from an imported file, so nothing else is ever turned into a path
  const pictureFile = (id) => {
    if (!PICTURE_ID.test(id)) throw failure('BAD_PICTURE');
    return path.join(imagesDir, `${id}.png`);
  };
  const toLooks = (looks) => (Array.isArray(looks) ? looks : []).map((look) => ({ file: pictureFile(look.id), dpi: look.dpi }));
  const toRules = (rules) => (Array.isArray(rules) ? rules : []).map((rule) => ({ ...rule, looks: toLooks(rule.looks) }));

  async function cropPicture(rect) {
    const id = crypto.randomBytes(8).toString('hex');
    const { x, y, w, h, dpi } = await ask('crop', { ...rect, file: pictureFile(id) });
    return { id, dpi, x, y, w, h };
  }
  const deletePicture = (id) => fs.rmSync(pictureFile(id), { force: true });

  // --- The picker: a window exactly on top of the chosen one, showing a still image of it ---
  async function openPicker(process, view, handle) {
    if (picker) throw failure('BUSY');
    picker = { win: null };
    try {
      const target = await lookAt(process);
      hideOverlayFromCapture(true);
      const at = await ask('freeze', { ...target, file: frozenFile });
      const bounds = boundsFor(at, target.via);
      const win = new BrowserWindow({
        ...bounds,
        frame: false,
        thickFrame: false,
        roundedCorners: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        show: false,
        hasShadow: false,
        enableLargerThanScreen: true,
        backgroundColor: '#1a1e26',
        webPreferences: { preload: path.join(__dirname, 'picker-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
      });
      picker.win = win;
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setMenu(null);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

      return await new Promise((resolve, reject) => {
        let answer = null;
        win.on('closed', () => resolve(answer));
        picker.onMessage = async (type, data) => {
          if (type === 'ready') return { ...view(at), words: getWords() };
          if (type === 'shown') {
            win.setBounds(bounds); // again, now that the window is on the right screen
            win.show();
            win.focus();
            return null;
          }
          if (type === 'close') {
            answer = data;
            win.close();
            return null;
          }
          return handle ? handle(type, data) : null;
        };
        win.loadFile(path.join(__dirname, 'picker.html')).catch(reject);
      });
    } finally {
      const { win } = picker;
      picker = null;
      if (win && !win.isDestroyed()) win.destroy();
      fs.rmSync(frozenFile, { force: true });
      hideOverlayFromCapture(isRunning);
      returnToApp();
    }
  }
  ipcMain.handle('picker:message', async (event, type, data) => {
    if (!picker?.win || picker.win.isDestroyed() || event.sender !== picker.win.webContents) return null;
    try {
      return await picker.onMessage(type, data);
    } catch (err) {
      return { error: err.message };
    }
  });

  const image = () => `data:image/png;base64,${fs.readFileSync(frozenFile).toString('base64')}`;

  const commands = {
    /**
     * Up to `max` pictures in one go, none when cancelled. With `anchor` (a picture the check already
     * has) it also answers where that one is right now, so the new one can be tied to it.
     */
    async capture({ process, max = 1, anchor }) {
      const made = [];
      const kept = await openPicker(process, () => ({ mode: 'capture', max, image: image() }), async (type, data) => {
        if (type !== 'crop') return null;
        const picture = await cropPicture(data);
        made.push(picture.id);
        return picture;
      });
      const keep = Array.isArray(kept) ? kept : [];
      const ids = new Set(keep.map((p) => p.id));
      made.filter((id) => !ids.has(id)).forEach(deletePicture);
      let anchorAt = null;
      if (keep.length && anchor) {
        const { isKnownSize, matches } = await ask('locate', { looks: toLooks(anchor.looks), min: anchor.min, color: anchor.color });
        if (isKnownSize) [anchorAt] = matches;
      }
      return { pictures: keep, anchorAt };
    },

    /** Part of the window to search in, as fractions of its size */
    pickArea: ({ process }) => openPicker(process, () => ({ mode: 'area', image: image() })),
    pickPoint: ({ process }) => openPicker(process, () => ({ mode: 'point', image: image() })),

    /**
     * Shows what the conditions of one IF find right now. Where a picture is not found, the user can
     * click the right place, which is kept as one more look of that picture.
     */
    async test({ process, rules, match, area }) {
      let met = false;
      const chosen = await openPicker(process, () => ({ mode: 'test', image: image() }), async (type, data) => {
        if (type === 'crop') return cropPicture(data);
        if (type !== 'search') return null;
        const items = [];
        for (const rule of toRules(rules)) {
          const { isKnownSize, matches } = await ask('locate', { looks: rule.looks, min: rule.min, color: rule.color });
          items.push({ not: !!rule.not, min: rule.min, isKnownSize, matches });
        }
        const verdict = await ask('find', { frozen: true, rules: toRules(rules), match, area }).catch((err) => {
          if (err.code === 'OTHER_SIZE') return { met: false };
          throw err;
        });
        met = verdict.met;
        return { items, met };
      });
      return { met, chosen: Array.isArray(chosen) ? chosen : [] };
    },

    find: async ({ process, rules, match, area, at }) => ask('find', { ...(await lookAt(process)), rules: toRules(rules), match, area, at }),
    front: async ({ process }) => ask('front', await lookAt(process)),
    /** How many pixels of the window changed since the last call with `remember` */
    compare: async ({ process, remember }) => ask('compare', { ...(await lookAt(process)), remember: !!remember }),
    cursor: () => ask('cursor'),
    at: ({ x, y }) => ask('at', { x, y }),
    /** For macros with mouse steps, which have no window of their own: may they click here? */
    async place() {
      const { process: under, front } = await ask('at', await ask('cursor'));
      return { isBlocked: COMPETITIVE_GAMES.test(front) || COMPETITIVE_GAMES.test(under), isOwn: isOwnProcess(front), isUnderOwn: isOwnProcess(under) };
    },

    picture: (id) => `data:image/png;base64,${fs.readFileSync(pictureFile(id)).toString('base64')}`,

    exportPictures: (ids) => Object.fromEntries(ids.filter((id) => fs.existsSync(pictureFile(id)))
      .map((id) => [id, fs.readFileSync(pictureFile(id)).toString('base64')])),

    importPictures(pictures) {
      for (const [id, data] of Object.entries(pictures || {})) {
        const file = pictureFile(id);
        const bytes = Buffer.from(String(data), 'base64');
        if (bytes.length > MAX_PICTURE_BYTES || !bytes.subarray(0, 8).equals(PNG_START)) throw failure('BAD_PICTURE');
        if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
      }
      return true;
    },

    /** Deletes pictures that no flow uses any more */
    cleanPictures(usedIds) {
      const used = new Set(usedIds);
      const unused = fs.readdirSync(imagesDir).filter((name) => {
        const id = path.basename(name, '.png');
        return name.endsWith('.png') && PICTURE_ID.test(id) && !used.has(id);
      });
      unused.forEach((name) => fs.rmSync(path.join(imagesDir, name), { force: true }));
      return unused.length;
    },

    /** Shows what a flow does in the terminal too, for an app that was started from one */
    note(text) {
      if (typeof text === 'string') console.log('[Flow]', text.slice(0, 300));
      return true;
    },

    setRunning(on) {
      isRunning = !!on;
      if (!picker) hideOverlayFromCapture(isRunning);
      return true;
    }
  };

  for (const [name, run] of Object.entries(commands)) {
    const channel = `flow:${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    ipcMain.handle(channel, async (event, query) => {
      try {
        return { ok: true, result: await run(query ?? {}) };
      } catch (err) {
        if (!err.code || !MESSAGES[err.code]) console.error(`[Finder] ${name}:`, err);
        return { ok: false, code: MESSAGES[err.code] ? err.code : 'FAILED', error: MESSAGES[err.code] ? err.message : t(MESSAGES.FAILED) };
      }
    });
  }

  return {
    /** Releases every key and mouse button that Windows thinks is down */
    async letGo() {
      try { await ask('let-go'); } catch (err) { console.error('[Finder] let-go:', err.message); }
    },
    close() {
      isClosed = true;
      if (picker?.win && !picker.win.isDestroyed()) picker.win.destroy();
      try { child?.kill(); } catch (e) {}
    }
  };
}

module.exports = { createFinder, COMPETITIVE_GAMES };
