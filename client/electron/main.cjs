const { app, BrowserWindow, dialog, ipcMain, globalShortcut, Menu, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { spawn, execFile } = require('child_process');
const { createStore } = require('./store.cjs');
const { SerialLink, listPorts } = require('./serial.cjs');
const { stopVariants } = require('./stopKeys.cjs');
const { createFinder, COMPETITIVE_GAMES } = require('./finder.cjs');
const { VirtualLink, isVirtual } = require('./virtual.cjs');
const { useLanguageOf } = require('./language.cjs');
const { createMuMu } = require('./mumu.cjs');
const { createMcp } = require('./mcp.cjs');
const { connectClaude } = require('./claude.cjs');
const { connectAntigravity } = require('./antigravity.cjs');
const { addSkill, skillState, SKILL } = require('./skill.cjs');

const APP_NAME = 'Macro Control Center';
const DEV_URL = 'http://127.0.0.1:5189';
const DIST_INDEX = path.join(__dirname, '../dist/index.html');
const ICON_PATH = path.join(__dirname, 'assets/icon.png');
const FOCUS_MONITOR_EXE = path.join(__dirname, 'bin/FocusMonitor.exe');

// `npm run electron:dev` passes --dev and uses the Vite server.
// Everything else (npm start, a packaged build) runs from the built files.
const isDev = process.argv.includes('--dev') && !app.isPackaged;

app.setName(APP_NAME);
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
}

let mainWindow = null;
let overlayWindow = null;
let store = null;

// Two copies would fight over the COM port and the global hotkeys
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  app.quit();
}
app.on('second-instance', () => {
  if (!isAlive(mainWindow)) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

function isAlive(win) {
  return !!win && !win.isDestroyed();
}

function sendTo(win, channel, data) {
  if (isAlive(win)) win.webContents.send(channel, data);
}

function broadcastToWindows(channel, data) {
  sendTo(mainWindow, channel, data);
  sendTo(overlayWindow, channel, data);
}

// --- Who presses the keys: the ESP32, or VirtualBoard.exe in its place ---
const INPUT_MODE_KEY = 'macro_control_input_mode'; // 'board' | 'pc' | 'window' | 'mumu'
const MUMU_PLAYER_KEY = 'macro_control_mumu_player';
const LANGUAGE_KEY = 'macro_control_language'; // 'en' | 'th'
useLanguageOf(() => store?.get(LANGUAGE_KEY));
const mumu = createMuMu({ getChosen: () => store.get(MUMU_PLAYER_KEY) });

let lastSerialStatus = { connected: false };
let hasBluetooth = false;

// In these two modes the keys arrive in Windows itself, as if someone pressed them
const pressesRealKeys = () => link === serial || link.mode === 'pc';

// Without power or Bluetooth the board cannot release what it was holding, so do it here
function letGoIfActive() {
  if (isBoardActive && pressesRealKeys()) finder?.letGo();
}

const linkEvents = {
  onData: (line) => {
    if (line.startsWith('STAT:')) {
      const hadBluetooth = hasBluetooth;
      hasBluetooth = /"ble":(1|true)/.test(line);
      if (hadBluetooth && !hasBluetooth) letGoIfActive();
      setBoardActive(/"st":"(run|pause|live)"/.test(line));
    }
    broadcastToWindows('serial:data', line);
  },
  onStatus: (status) => {
    lastSerialStatus = status;
    if (!status.connected) {
      if (!status.manual) letGoIfActive();
      hasBluetooth = false;
      setBoardActive(false);
    }
    broadcastToWindows('serial:status', status);
  }
};
const serial = new SerialLink(linkEvents);
const virtual = new VirtualLink({ ...linkEvents, mumu, blocked: COMPETITIVE_GAMES });
let link = serial; // the one in use, never both

async function connectLink(port) {
  const next = isVirtual(port) ? virtual : serial;
  if (next !== link) {
    await link.disconnect();
    link = next;
  }
  return link.connect(port);
}

// Straight to whoever presses the keys, without waiting for the UI
function stopNow() {
  finder?.stopLive();
  serial.stopNow();
  virtual.stopNow();
}

// --- Focus monitor (Win32 foreground window events from FocusMonitor.exe) ---
let focusMonitorProcess = null;
let focusMonitorRestarts = 0;
let currentFocus = { process: '', title: '', isSelf: false };

// "electron" while developing, the app's own exe name once packaged
const OWN_PROCESS_NAME = path.basename(process.execPath, path.extname(process.execPath)).toLowerCase();
const isOwnProcess = (name) => (name || '').toLowerCase() === OWN_PROCESS_NAME;

// --- Flows: finding pictures on the screen ---
let finder = null;

// The HUD must not end up in the picture of the window it floats over
function hideOverlayFromCapture(isHidden) {
  if (isAlive(overlayWindow)) overlayWindow.setContentProtection(isHidden);
}

function startFocusMonitor() {
  if (!fs.existsSync(FOCUS_MONITOR_EXE)) {
    console.warn('[FocusMonitor] Binary not found at:', FOCUS_MONITOR_EXE);
    return;
  }

  const child = spawn(FOCUS_MONITOR_EXE, [], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  focusMonitorProcess = child;

  // readline joins partial chunks, so long or non-English titles are never cut in half
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const [proc = '', ...rest] = line.split('|||');
    const focus = { process: proc.trim(), title: rest.join('|||').trim() };
    if (!focus.process && !focus.title) return;
    currentFocus = { ...focus, isSelf: isOwnProcess(focus.process) };
    broadcastToWindows('focus:changed', currentFocus);
  });

  const handleGone = (reason) => {
    if (focusMonitorProcess !== child) return; // we stopped it ourselves
    focusMonitorProcess = null;
    console.warn('[FocusMonitor] Stopped unexpectedly:', reason);
    // Focus Guard depends on it, so bring it back a few times before giving up
    if (focusMonitorRestarts < 5) {
      focusMonitorRestarts += 1;
      setTimeout(() => {
        if (!focusMonitorProcess && !isQuitting) startFocusMonitor();
      }, 1000 * focusMonitorRestarts);
    }
  };
  child.on('exit', (code) => handleGone(`exit code ${code}`));
  child.on('error', (err) => handleGone(err.message));
}

function stopFocusMonitor() {
  const child = focusMonitorProcess;
  focusMonitorProcess = null;
  if (child) {
    try { child.kill(); } catch (e) {}
  }
}

// --- Windows ---
const WEB_PREFERENCES = {
  preload: path.join(__dirname, 'preload.cjs'),
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: false,
  backgroundThrottling: false
};

// --- Display size ---
// The page is laid out in its own units and shown at this zoom, so everything grows evenly.
// Window sizes below are in page units too.
const UI_SCALE_KEY = 'macro_control_ui_scale';
const UI_SCALES = [1, 1.1, 1.2, 1.3, 1.4, 1.5];
const DEFAULT_UI_SCALE = 1.2;
const MAIN_SIZE = { width: 620, height: 720, minWidth: 560, minHeight: 440 };
const OVERLAY_SIZE = { width: 344, height: 118 };

function uiScale() {
  const saved = Number(store.get(UI_SCALE_KEY));
  return UI_SCALES.includes(saved) ? saved : DEFAULT_UI_SCALE;
}

// Keeps a window inside the screen it is on
function fitToScreen(bounds) {
  const { workArea: a } = screen.getDisplayMatching(bounds);
  const width = Math.min(bounds.width, a.width);
  const height = Math.min(bounds.height, a.height);
  return {
    width,
    height,
    x: Math.min(Math.max(bounds.x, a.x), a.x + a.width - width),
    y: Math.min(Math.max(bounds.y, a.y), a.y + a.height - height)
  };
}

function minimumSize(scale) {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return [
    Math.min(Math.round(MAIN_SIZE.minWidth * scale), width),
    Math.min(Math.round(MAIN_SIZE.minHeight * scale), height)
  ];
}

let appliedScale = DEFAULT_UI_SCALE;

function applyUiScale() {
  const scale = uiScale();
  const change = scale / appliedScale;
  appliedScale = scale;

  if (isAlive(mainWindow)) {
    mainWindow.setMinimumSize(...minimumSize(scale));
    if (!mainWindow.isMaximized() && change !== 1) {
      const b = mainWindow.getBounds();
      mainWindow.setBounds(fitToScreen({ ...b, width: Math.round(b.width * change), height: Math.round(b.height * change) }));
    }
    mainWindow.webContents.setZoomFactor(scale);
  }
  if (isAlive(overlayWindow)) {
    const b = overlayWindow.getBounds();
    overlayWindow.setBounds(fitToScreen({
      ...b,
      width: Math.round(OVERLAY_SIZE.width * scale),
      height: Math.round(OVERLAY_SIZE.height * scale)
    }));
    overlayWindow.webContents.setZoomFactor(scale);
  }
}

function loadUi(win, query) {
  win.webContents.on('dom-ready', () => win.webContents.setZoomFactor(uiScale()));
  // The UI never needs to open or go to other pages
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.on('did-fail-load', (event, code, description, url, isMainFrame) => {
    if (isMainFrame) console.error(`[Electron] Failed to load ${url}: ${code} ${description}`);
  });

  if (isDev) {
    win.loadURL(query ? `${DEV_URL}/?${new URLSearchParams(query)}` : DEV_URL);
  } else {
    win.loadFile(DIST_INDEX, query ? { query } : undefined);
  }
}

function readBounds(key) {
  try {
    return JSON.parse(store.get(key));
  } catch (e) {
    return null;
  }
}

// Saved positions are only used if that spot is still on a connected screen
function isOnScreen(bounds) {
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  return screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x + 80 > a.x && bounds.x + 80 < a.x + a.width &&
    bounds.y >= a.y - 10 && bounds.y + 40 < a.y + a.height);
}

function saveQuietly(key, value) {
  try {
    store.set(key, value);
  } catch (err) {
    console.error(`[Store] Could not save ${key}:`, err.message);
  }
}

function createOverlayWindow() {
  if (isAlive(overlayWindow)) return;

  const scale = uiScale();
  const width = Math.round(OVERLAY_SIZE.width * scale);
  const height = Math.round(OVERLAY_SIZE.height * scale);
  overlayWindow = new BrowserWindow({
    width,
    height,
    title: `${APP_NAME} HUD`,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    icon: ICON_PATH,
    webPreferences: { ...WEB_PREFERENCES, zoomFactor: scale }
  });
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const saved = readBounds('window_overlay_position');
  if (isOnScreen(saved)) {
    const { x, y } = fitToScreen({ x: saved.x, y: saved.y, width, height });
    overlayWindow.setPosition(x, y);
  } else {
    const area = screen.getPrimaryDisplay().workArea;
    overlayWindow.setPosition(area.x + Math.max(20, area.width - width - 20), area.y + 30);
  }

  overlayWindow.on('moved', () => {
    const [x, y] = overlayWindow.getPosition();
    saveQuietly('window_overlay_position', JSON.stringify({ x, y }));
  });
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  loadUi(overlayWindow, { overlay: 'true' });
}

function showOverlay() {
  createOverlayWindow();
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.showInactive();
}

function hideOverlay() {
  if (isAlive(overlayWindow)) overlayWindow.hide();
}

// An alert is shown in the HUD, which comes up for it and goes again when it was not there before
const ALERT_MS = 15000;
let alert = null;
let alertTimer = null;
let hidesAfterAlert = false;

function tellAlert() {
  if (isAlive(overlayWindow)) overlayWindow.webContents.send('bus:message', { type: 'alert', alert });
}

function showAlert({ title, text, kind }) {
  const isShown = isAlive(overlayWindow) && overlayWindow.isVisible();
  if (!isShown) hidesAfterAlert = true;
  alert = { title: String(title ?? '').slice(0, 200), text: String(text ?? '').slice(0, 300), kind: kind === 'error' ? 'error' : 'info' };
  showOverlay();
  tellAlert(); // a HUD that is only being made asks for it itself
  if (isAlive(mainWindow) && !mainWindow.isFocused()) mainWindow.flashFrame(true);
  clearTimeout(alertTimer);
  alertTimer = setTimeout(closeAlert, ALERT_MS);
}

function closeAlert() {
  clearTimeout(alertTimer);
  if (!alert) return;
  alert = null;
  tellAlert();
  if (hidesAfterAlert) hideOverlay();
  hidesAfterAlert = false;
}

let hasUnsavedChanges = false;
let closeConfirmed = false;
let isQuitting = false;

function createWindow() {
  Menu.setApplicationMenu(null);
  hasUnsavedChanges = false;
  closeConfirmed = false;

  const scale = uiScale();
  appliedScale = scale;
  const [minWidth, minHeight] = minimumSize(scale);
  const normal = { width: Math.round(MAIN_SIZE.width * scale), height: Math.round(MAIN_SIZE.height * scale) };
  const saved = readBounds('window_main_bounds');
  let bounds = normal;
  if (isOnScreen(saved)) {
    // Sizes saved by versions before 2.2 were for a smaller layout, so only their position is used
    const size = saved.scale > 0 ? saved : normal;
    bounds = fitToScreen({
      x: saved.x,
      y: saved.y,
      width: Math.max(minWidth, size.width || 0),
      height: Math.max(minHeight, size.height || 0)
    });
  } else {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    bounds = { width: Math.min(normal.width, width), height: Math.min(normal.height, height) };
  }

  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth,
    minHeight,
    backgroundColor: '#1a1e26',
    title: APP_NAME,
    icon: ICON_PATH,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: { ...WEB_PREFERENCES, zoomFactor: scale }
  });

  mainWindow.on('maximize', () => sendTo(mainWindow, 'window:maximized-change', true));
  mainWindow.on('unmaximize', () => sendTo(mainWindow, 'window:maximized-change', false));

  // Hotkeys are only released while the user is recording keys inside this window
  mainWindow.on('focus', applyShortcuts);
  mainWindow.on('blur', applyShortcuts);

  mainWindow.on('close', (event) => {
    if (hasUnsavedChanges && !closeConfirmed) {
      event.preventDefault();
      sendTo(mainWindow, 'app:close-requested');
      return;
    }
    saveQuietly('window_main_bounds', JSON.stringify({ ...mainWindow.getNormalBounds(), scale: appliedScale }));
  });

  // The hidden overlay would otherwise keep the whole app running in the background
  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });

  const failSafeStop = (reason) => {
    console.error(`[Electron] ${reason} - stopping the macro`);
    stopNow();
    // The page can no longer answer the "unsaved changes" question
    hasUnsavedChanges = false;
  };
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    failSafeStop(`Window process ended (${details.reason})`);
  });
  mainWindow.on('unresponsive', () => failSafeStop('Window stopped responding'));

  // A reload forgets any key recording that was in progress
  mainWindow.webContents.on('did-start-loading', () => {
    shortcutsSuspended = false;
    applyShortcuts();
  });

  loadUi(mainWindow);
}

// --- Global shortcuts ---
const SHORTCUT_ACTIONS = {
  toggleRun: 'TOGGLE_RUN',
  togglePause: 'TOGGLE_PAUSE',
  emergencyStop: 'EMERGENCY_STOP',
  saveClip: 'SAVE_CLIP'
};
const SHORTCUT_DEBOUNCE_MS = 200;

let configuredShortcuts = { toggleRun: 'F6', togglePause: 'F7', emergencyStop: 'F8', saveClip: 'F9' };
let clipKey = null; // only taken from other programs while a flow runs
let shortcutsSuspended = false;
let failedShortcuts = [];
let shortcutsRegistered = false;
const lastActionTimestamps = {};

function normalizeAccelerator(shortcut) {
  return String(shortcut || '').trim().replace(/\bCtrl\b/i, 'CommandOrControl') || null;
}

function handleShortcut(action) {
  const now = Date.now();
  // The kill switch is never debounced and never waits for the UI
  if (action === 'EMERGENCY_STOP') {
    stopNow();
  } else if (now - (lastActionTimestamps[action] || 0) < SHORTCUT_DEBOUNCE_MS) {
    return;
  }
  lastActionTimestamps[action] = now;
  sendTo(mainWindow, 'shortcut:triggered', { action, timestamp: now });
}

// The stop key has to work while the board holds Ctrl, Alt, Shift or Win, see stopKeys.cjs. Only while
// the board is active, because other programs use combinations like Alt+F8 themselves.
let isBoardActive = false;
let extraStopKeys = [];

function setBoardActive(isActive) {
  if (isActive === isBoardActive) return;
  isBoardActive = isActive;
  applyExtraStopKeys();
}

function applyExtraStopKeys() {
  for (const accelerator of extraStopKeys) globalShortcut.unregister(accelerator);
  extraStopKeys = [];
  applyClipKey();
  if (!isBoardActive || !pressesRealKeys() || !shortcutsRegistered) return;
  const { emergencyStop, toggleRun, togglePause } = configuredShortcuts;
  for (const accelerator of stopVariants(normalizeAccelerator(emergencyStop), [toggleRun, togglePause].map(normalizeAccelerator))) {
    try {
      if (globalShortcut.register(accelerator, () => handleShortcut('EMERGENCY_STOP'))) extraStopKeys.push(accelerator);
    } catch (err) {
      console.error(`[Shortcut] ${accelerator}:`, err.message);
    }
  }
}

function applyClipKey() {
  if (clipKey) globalShortcut.unregister(clipKey);
  clipKey = null;
  if (!finder?.isFlowRunning || !shortcutsRegistered) return;
  const accelerator = normalizeAccelerator(configuredShortcuts.saveClip);
  try {
    if (accelerator && globalShortcut.register(accelerator, () => handleShortcut('SAVE_CLIP'))) clipKey = accelerator;
  } catch (err) {
    console.error(`[Shortcut] ${accelerator}:`, err.message);
  }
}

function applyShortcuts(force = false) {
  const shouldRegister = !(shortcutsSuspended && isAlive(mainWindow) && mainWindow.isFocused());
  if (force !== true && shouldRegister === shortcutsRegistered) return;

  globalShortcut.unregisterAll();
  extraStopKeys = [];
  clipKey = null;
  shortcutsRegistered = shouldRegister;
  if (!shouldRegister) return;

  failedShortcuts = [];
  // Kill switch first, so it wins if two actions were ever given the same key
  for (const name of ['emergencyStop', 'toggleRun', 'togglePause']) {
    const accelerator = normalizeAccelerator(configuredShortcuts[name]);
    let ok = false;
    try {
      ok = !!accelerator && globalShortcut.register(accelerator, () => handleShortcut(SHORTCUT_ACTIONS[name]));
    } catch (err) {
      console.error(`[Shortcut] ${accelerator}:`, err.message);
    }
    if (!ok) {
      failedShortcuts.push(name);
      console.warn(`[Shortcut] Could not register ${accelerator} for ${name}`);
    }
  }
  applyExtraStopKeys();
}

// --- IPC ---
// app.getVersion() would give Electron's own version when the app is not packaged
ipcMain.handle('app:get-version', () => require('../package.json').version);

ipcMain.handle('shortcuts:get', () => configuredShortcuts);
ipcMain.handle('shortcuts:update', (event, next) => {
  for (const name of Object.keys(SHORTCUT_ACTIONS)) {
    if (next && typeof next[name] === 'string') configuredShortcuts[name] = next[name];
  }
  applyShortcuts(true);
  return { success: failedShortcuts.length === 0, failed: failedShortcuts, shortcuts: configuredShortcuts };
});
ipcMain.handle('shortcuts:suspend', (event, suspended) => {
  shortcutsSuspended = !!suspended;
  applyShortcuts();
});

ipcMain.handle('serial:connect', (event, portPath) => {
  if (!portPath || typeof portPath !== 'string') {
    return { success: false, error: 'No serial port selected' };
  }
  return connectLink(portPath).catch((err) => ({ success: false, error: err.message }));
});
ipcMain.handle('serial:disconnect', async () => {
  await link.disconnect();
  return { success: true };
});
ipcMain.handle('serial:send', (event, packet) => link.send(String(packet)));
ipcMain.handle('serial:list-ports', () => listPorts());
ipcMain.handle('serial:status', () => lastSerialStatus);
ipcMain.handle('mumu:list', async () => {
  const answer = await mumu.list();
  virtual.aim().catch(() => {});
  return answer;
});

ipcMain.handle('window:minimize', () => { if (isAlive(mainWindow)) mainWindow.minimize(); });
ipcMain.handle('window:maximize', () => {
  if (!isAlive(mainWindow)) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:close', (event, force) => {
  if (!isAlive(mainWindow)) return;
  if (force === true) closeConfirmed = true;
  mainWindow.close();
});
ipcMain.handle('window:is-maximized', () => isAlive(mainWindow) && mainWindow.isMaximized());
ipcMain.handle('window:set-unsaved', (event, unsaved) => { hasUnsavedChanges = !!unsaved; });

ipcMain.handle('overlay:show', () => {
  hidesAfterAlert = false;
  showOverlay();
});
// The run is over, but what it had to say stays for a moment. The button in the HUD hides both.
ipcMain.handle('overlay:hide', (event) => {
  if (!alert) return hideOverlay();
  hidesAfterAlert = true;
  if (isAlive(overlayWindow) && event.sender === overlayWindow.webContents) closeAlert();
});
ipcMain.handle('alert:show', (event, wanted) => showAlert(wanted || {}));
ipcMain.handle('alert:current', () => alert);
ipcMain.handle('alert:close', () => closeAlert());
ipcMain.handle('overlay:toggle', () => {
  if (isAlive(overlayWindow) && overlayWindow.isVisible()) hideOverlay();
  else showOverlay();
});
// The main window decides what a HUD button does, so both windows always agree.
// STOP also goes straight to the board in case the main window is stuck.
const OVERLAY_COMMANDS = new Set(['PAUSE', 'RESUME', 'STOP', 'UNSTICK']);
ipcMain.handle('overlay:send-command', (event, cmd) => {
  if (!OVERLAY_COMMANDS.has(cmd)) return;
  if (cmd === 'STOP') stopNow();
  sendTo(mainWindow, 'overlay:command', cmd);
});

ipcMain.handle('focus:get', () => currentFocus);
ipcMain.handle('windows:list', () => new Promise((resolve) => {
  if (!fs.existsSync(FOCUS_MONITOR_EXE)) return resolve([]);
  execFile(FOCUS_MONITOR_EXE, ['list'], { windowsHide: true, timeout: 3000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
    if (err) {
      console.warn('[Windows:list]', err.message);
      return resolve([]);
    }
    try {
      const list = JSON.parse(stdout.trim());
      resolve(Array.isArray(list) ? list.filter((w) => !isOwnProcess(w.process)) : []);
    } catch (e) {
      console.warn('[Windows:list] parse error:', e.message);
      resolve([]);
    }
  });
}));

// Settings and macros. The page needs them before its first render, hence the sync read.
ipcMain.on('store:load', (event) => {
  event.returnValue = { data: store.all(), recovered: store.recoveredFromBackup };
});
ipcMain.handle('store:set', (event, key, value) => {
  try {
    store.set(String(key), value === null ? null : String(value));
  } catch (err) {
    console.error('[Store] Save failed:', err.message);
    return { success: false, error: err.message };
  }
  if (key === UI_SCALE_KEY) applyUiScale();
  for (const win of [mainWindow, overlayWindow]) {
    if (isAlive(win) && win.webContents !== event.sender) {
      win.webContents.send('store:changed', { key, value });
    }
  }
  return { success: true };
});
// --- An AI that helps: its requests are answered by the main window ---
let mcp = null;
let nextCall = 1;
const calls = new Map();
const callPage = (name, args) => new Promise((resolve, reject) => {
  if (!isAlive(mainWindow)) return reject(new Error('The app is closing.'));
  const id = nextCall++;
  calls.set(id, resolve);
  return sendTo(mainWindow, 'mcp:call', { id, name, args });
});
ipcMain.handle('mcp:set', (event, isOn) => mcp.set(!!isOn));
ipcMain.handle('mcp:status', () => mcp.status());
ipcMain.handle('mcp:new-token', () => mcp.newToken());
ipcMain.handle('mcp:connect-claude', () => connectClaude(mcp.status()));
ipcMain.handle('mcp:connect-antigravity', () => connectAntigravity(mcp.status()));
ipcMain.handle('mcp:skill', () => SKILL);
ipcMain.handle('mcp:add-skill', () => addSkill());
ipcMain.handle('mcp:skill-state', () => skillState());
ipcMain.handle('mcp:answer', (event, id, answer) => {
  calls.get(id)?.(answer);
  calls.delete(id);
});
// A question came up. The window comes forward without taking the keyboard from another program.
ipcMain.handle('mcp:call-for-user', () => {
  if (!isAlive(mainWindow)) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.showInactive();
  mainWindow.moveTop();
  mainWindow.flashFrame(true);
});

// Short-lived state shared between the two windows, never written to disk
ipcMain.handle('bus:publish', (event, message) => {
  for (const win of [mainWindow, overlayWindow]) {
    if (isAlive(win) && win.webContents !== event.sender) win.webContents.send('bus:message', message);
  }
});

// --- App lifecycle ---
if (isFirstInstance) {
  app.whenReady().then(() => {
    if (!isDev && !fs.existsSync(DIST_INDEX)) {
      dialog.showErrorBox(APP_NAME, 'The app has not been built yet.\n\nRun "npm run build" in the project folder, then start it again.');
      app.exit(1);
      return;
    }
    store = createStore(path.join(app.getPath('userData'), 'macro-data.json'));
    finder = createFinder({
      imagesDir: path.join(app.getPath('userData'), 'images'),
      recordingsDir: path.join(app.getPath('userData'), 'recordings'),
      isOwnProcess,
      hideOverlayFromCapture,
      // Number 0 is for commands whose answer nobody waits for
      press: (verb, code) => { link.send(`DO:0 ${verb} ${code}\n`); },
      // Where flows look: at the screen, into one window from behind, or into MuMu
      getSource: (chosen) => {
        const mode = chosen || store.get(INPUT_MODE_KEY);
        return mode === 'mumu' ? mumu.source() : mode === 'window' ? { via: 'window' } : {};
      },
      onRunning: () => applyClipKey(),
      stepBack: () => { if (isAlive(mainWindow)) mainWindow.minimize(); },
      returnToApp: () => {
        if (!isAlive(mainWindow)) return;
        mainWindow.show();
        mainWindow.focus();
      }
    });
    mcp = createMcp({ store, version: require('../package.json').version, callPage, onChange: (status) => sendTo(mainWindow, 'mcp:status', status) });
    createWindow();
    createOverlayWindow();
    applyShortcuts(true);
    startFocusMonitor();
    mcp.start();
  });
}

app.on('window-all-closed', () => app.quit());

// Give the board a moment to receive STOP and release the port before the process ends
app.on('will-quit', (event) => {
  if (isQuitting) return;
  isQuitting = true;
  event.preventDefault();
  globalShortcut.unregisterAll();
  mcp?.close();
  stopFocusMonitor();
  finder?.close();
  const giveUp = new Promise((resolve) => setTimeout(resolve, 2500));
  Promise.race([Promise.all([serial.disconnect(), virtual.disconnect()]), giveUp]).finally(() => app.exit(0));
});
