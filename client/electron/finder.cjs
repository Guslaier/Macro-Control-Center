// Everything a flow needs from the screen: runs ScreenFinder.exe, keeps the captured pictures
// (as PNG files in the app's data folder, they never leave this PC), and opens the full-window
// picker where the user drags a frame around something.
const { BrowserWindow, ipcMain, screen } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { createRecordings } = require('./recordings.cjs');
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

/**
 * `getSource(mode)` says where to look, `press(verb, code)` passes on the keys of live control.
 */
function createFinder({ imagesDir, recordingsDir, isOwnProcess, hideOverlayFromCapture, returnToApp, stepBack, getSource, press, onRunning = () => {} }) {
  let child = null;
  let nextId = 1;
  let isClosed = false;
  let isRunning = false; // a flow is running
  let isLive = false;    // live control may press keys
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
      if (answer.ev === 'do') {
        if (isLive && child === mine) press(answer.verb, answer.code);
        return;
      }
      if (answer.ev) {
        console.error('[Finder]', answer.detail);
        return;
      }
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
      isLive = false;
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

  const recordings = createRecordings({ dir: recordingsDir, ask });

  // What every look at a window needs to know. Without a mode it is the one chosen in Settings.
  const lookAt = async (process, mode) => {
    const source = await getSource(mode);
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
  const toLooks = (looks) => (Array.isArray(looks) ? looks : []).map(({ id, dpi, winW, winH }) => ({ file: pictureFile(id), dpi, winW, winH }));
  const toRules = (rules) => (Array.isArray(rules) ? rules : []).map((rule) => ({ ...rule, looks: toLooks(rule.looks) }));
  const toArea = (area) => (area?.on ? { ...area, on: { ...area.on, file: pictureFile(area.on.id) } } : area || null);
  const toSensors = (sensors) => (Array.isArray(sensors) ? sensors : []).map((s) => ({ ...s, looks: toLooks(s.looks), area: toArea(s.area), from: toArea(s.from) }));

  async function cropPicture(rect) {
    const id = crypto.randomBytes(8).toString('hex');
    const { x, y, w, h, dpi, winW, winH } = await ask('crop', { ...rect, file: pictureFile(id) });
    return { id, dpi, x, y, w, h, winW, winH };
  }
  const deletePicture = (id) => fs.rmSync(pictureFile(id), { force: true });

  // --- The picker: a window exactly on top of the chosen one, showing a still image of it ---
  async function openPicker({ process, mode }, view, handle) {
    if (picker) throw failure('BUSY');
    picker = { win: null };
    try {
      const target = await lookAt(process, mode);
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
    async capture({ process, mode, max = 1, anchor }) {
      const made = [];
      const kept = await openPicker({ process, mode }, () => ({ mode: 'capture', max, image: image() }), async (type, data) => {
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
    async pickArea(q) {
      const made = [];
      const area = await openPicker(q, () => ({ mode: 'area', image: image() }), async (type, data) => {
        if (type !== 'crop') return null;
        const picture = await cropPicture(data);
        made.push(picture.id);
        return picture;
      });
      made.filter((id) => id !== area?.on?.id).forEach(deletePicture);
      return area;
    },
    pickPoint: (q) => openPicker(q, () => ({ mode: 'point', image: image() })),

    /**
     * Sets up something to read from the screen: where, which colors, and a picture it is next to.
     * Shows the value while choosing. Answers the changed fields, or null.
     */
    async pickSensor({ process, mode, sensor }) {
      const made = [];
      const done = await openPicker({ process, mode }, () => ({ mode: 'sensor', sensor, image: image() }), async (type, data) => {
        if (type === 'crop') {
          const picture = await cropPicture(data);
          made.push(picture.id);
          return picture;
        }
        if (type === 'learn') return ask('learn', { frozen: true, sensors: toSensors([data.sensor]), says: String(data.says || '') });
        if (type !== 'read') return null;
        const query = { frozen: true, sensors: toSensors([{ ...data, name: 'value' }]) };
        // A live picture finds out its size during the first looks
        for (let i = 0; i < 10 && data.kind === 'copy' && !data.size; i++) await ask('read', query);
        return (await ask('read', query)).value;
      });
      const used = new Set([done?.area?.on?.id, done?.from?.on?.id, ...(done?.looks || []).map((l) => l.id)]);
      made.filter((id) => !used.has(id)).forEach(deletePicture);
      return done;
    },

    /**
     * Shows what the conditions of one IF find right now. Where a picture is not found, the user can
     * click the right place, which is kept as one more look of that picture.
     */
    async test({ process, mode, rules, match, area }) {
      let met = false;
      const chosen = await openPicker({ process, mode }, () => ({ mode: 'test', image: image() }), async (type, data) => {
        if (type === 'crop') return cropPicture(data);
        if (type !== 'search') return null;
        const items = [];
        for (const rule of toRules(rules)) {
          const { isKnownSize, matches } = await ask('locate', { looks: rule.looks, min: rule.min, color: rule.color });
          items.push({ not: !!rule.not, min: rule.min, isKnownSize, matches });
        }
        const verdict = await ask('find', { frozen: true, rules: toRules(rules), match, area: toArea(area) }).catch((err) => {
          if (err.code === 'OTHER_SIZE') return { met: false };
          throw err;
        });
        met = verdict.met;
        return { items, met };
      });
      return { met, chosen: Array.isArray(chosen) ? chosen : [] };
    },

    find: async ({ process, mode, rules, match, area, at }) => ask('find', { ...(await lookAt(process, mode)), rules: toRules(rules), match, area: toArea(area), at }),
    front: async ({ process, mode }) => ask('front', await lookAt(process, mode)),
    /** Right after the user has pressed a button here. When Windows refuses, this app steps back first. */
    async toFront({ process }) {
      const target = { process: checkProcess(process) };
      const first = await ask('to-front', target);
      if (first.isFront) return { isFront: true, steppedBack: false };
      stepBack();
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { ...(await ask('to-front', target)), steppedBack: true };
    },
    /** How many pixels of the window changed since the last call with `remember` */
    compare: async ({ process, mode, remember }) => ask('compare', { ...(await lookAt(process, mode)), remember: !!remember }),

    // --- Values ---
    read: async ({ process, mode, sensors, isHurried = false }) => ask('read', { ...(await lookAt(process, mode)), sensors: toSensors(sensors), isHurried }),
    /** A small picture of the window and what is read from it */
    watch: async ({ process, mode, sensors, width, region, isHurried = false }) => ask('watch', { ...(await lookAt(process, mode)), sensors: toSensors(sensors), width, region, isHurried }),
    /**
     * What is written at a value of the kind "number" right now, or was in a recorded picture. Answers
     * { count, signs: [{ text, shape }], wrong: [{ text, was, shape }], alike }, or with an image { learned, image }.
     */
    learn: async ({ process, mode, sensor, says, recording, ms, withImage }) => ask('learn', {
      ...(recording ? { file: recordings.pictureFile(recording, ms), dpi: recordings.get(recording).meta.dpi || 96 } : await lookAt(process, mode)),
      sensors: toSensors([sensor]), says: String(says || ''), withImage: !!withImage
    }),
    health: async ({ process, mode, ms }) => ask('health', { ...(await lookAt(process, mode)), ms }),

    // --- Live control ---
    async live({ process, mode, plan, isDry }) {
      const target = await lookAt(process, mode);
      isLive = true;
      return ask('live', { ...target, plan: { ...plan, sensors: toSensors(plan.sensors) }, isDry: !!isDry });
    },
    async liveState({ isPaused }) {
      const state = await ask('live-state', { isPaused: !!isPaused });
      return { ...state, error: state.error ? t(MESSAGES[state.error] || MESSAGES.FAILED) : null };
    },
    async liveStop() {
      await ask('live-stop');
      isLive = false;
      return true;
    },

    // --- Recordings ---
    recStart: async ({ process, mode, flow, by, isLookBack }) => recordings.start(await lookAt(process, mode), { flow, mode, by, isLookBack: !!isLookBack }),
    recClip: (q) => recordings.clip(q),
    recEvent: (entry) => recordings.event(entry),
    recStop: (q) => recordings.stop(q),
    recList: () => recordings.list(),
    recGet: (id) => recordings.get(id),
    recPicture: ({ id, ms }) => `data:image/jpeg;base64,${fs.readFileSync(recordings.pictureFile(id, ms)).toString('base64')}`,
    recKeep: ({ id, isKept }) => recordings.keep(id, isKept),
    recRemove: (id) => recordings.remove(id),
    /** Reads values from pictures that were recorded. Long recordings are asked for in parts. */
    async recMeasure({ id, pictures, sensors, checks = [] }) {
      const files = pictures.slice(0, 60).map((ms) => recordings.pictureFile(id, ms));
      const { rows } = await ask('measure', {
        files,
        dpi: recordings.get(id).meta.dpi || 96,
        sensors: toSensors(sensors),
        checks: checks.map(({ rules, match, area }) => ({ rules: toRules(rules), match, area: toArea(area) }))
      });
      return rows;
    },
    /** Several recorded pictures, or the same part of them, next to each other */
    recSheet: async ({ id, pictures, columns, region, width }) => ask('sheet', {
      files: pictures.slice(0, 24).map((ms) => recordings.pictureFile(id, ms)),
      labels: pictures.slice(0, 24).map((ms) => `${(ms / 1000).toFixed(2)} s`),
      columns, region, width
    }),

    // --- For the AI, which has no mouse to draw a frame with ---
    /** Keeps a part of the window, or of a recorded picture, for finding it again */
    async makePicture({ process, mode, region, recording, ms }) {
      if (picker) throw failure('BUSY');
      const id = crypto.randomBytes(8).toString('hex');
      const from = recording ? { from: recordings.pictureFile(recording, ms), dpi: recordings.get(recording).meta.dpi || 96 } : {};
      if (!recording) await ask('freeze', { ...(await lookAt(process, mode)), file: frozenFile });
      try {
        const { w, h, dpi, winW, winH } = await ask('crop', { ...from, region, file: pictureFile(id) });
        return { id, dpi, w, h, winW, winH };
      } finally {
        fs.rmSync(frozenFile, { force: true });
      }
    },
    colors: async ({ process, mode, points, region, recording, ms }) => ask('colors', {
      ...(recording ? { file: recordings.pictureFile(recording, ms) } : await lookAt(process, mode)), points, region
    }),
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
      onRunning();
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
    commands,
    recordings,
    pictureFile,
    get isFlowRunning() { return isRunning; },
    /** Right away, without waiting for the flow */
    stopLive() {
      if (!isLive) return;
      isLive = false;
      ask('live-stop').catch(() => {});
    },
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
