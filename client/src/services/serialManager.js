import { storage } from './storage.js';
import { ACTIVE_MODE_KEY, INPUT_MODE_KEY, WINDOW_TARGET_KEY, modeInfo, portOfMode } from './inputMode.js';
import { DEFAULT_LIMITS, analyzeProfile, buildSyncPacket, usesMouse } from './macroModel.js';
import { t } from './language.js';

const SAVED_PORT_KEY = 'macro_control_target_port';
const HEARTBEAT_MS = 500; // the board stops the macro after 2s without one
const RECONNECT_MS = 3000;
const SYNC_TIMEOUT_MS = 4000;
const NO_REPLY_WARNING_MS = 6000;
const LIVE_START_TIMEOUT_MS = 2000;
const MUMU_START_TIMEOUT_MS = 10000; // the app looks into MuMu first
const LIVE_TIMEOUT_MS = 1500;
const PORT_OPEN_PULSE_MS = 1500; // opening the port briefly pulls the board's BOOT line low

const OFFLINE_TELEMETRY = { state: 'idle', step: 0, total: 0, loop: 0, target: 0, j_ms: 0, ble: 0 };

// What the board's error codes mean for the user
const BOARD_ERRORS = {
  EMPTY_PROFILE: 'The board has no macro loaded.',
  EMPTY_STEPS: 'This macro has no steps yet.',
  BLE_NOT_CONNECTED: 'The board is not paired over Bluetooth yet. Pair it with the target PC first.',
  HOST_NOT_CONNECTED: 'The board lost contact with the app. Try again.',
  NOT_RUNNING: 'The macro is not running.',
  NOT_PAUSED: 'The macro is not paused.',
  BUSY: 'The board is running a macro. Stop it first.',
  RX_BUF_OVERFLOW: 'The macro is too large for this board.',
  MAX_STEPS_EXCEEDED: 'The macro has too many steps for this board.',
  FLASH_WRITE_FAIL: 'The board could not save the macro.',
  INVALID_JSON: 'The macro arrived damaged. Try again.',
  NOT_LIVE: 'The board stopped.',
  // Only without a board, see electron/bin/VirtualBoard.cs
  BLOCKED: 'This does not work in competitive online games.',
  NEEDS_ADMIN: 'This program runs as administrator, so Windows keeps the keys away from it. Start this app as administrator too.',
  NO_TARGET: 'Choose the window to work in first. You find it in Settings.',
  NO_WINDOW: 'The window was not found. Open the program first.',
  MINIMIZED: 'The window is minimized. Open it again. Other windows may cover it.',
  NO_PLAYER: 'MuMu is not open. Start the MuMu player first.',
  LEFT_ONLY: 'Android only knows taps, so there is no right or middle click in MuMu.',
  REFUSED: 'Windows refused the key or the click.',
  NO_MOVE: 'The mouse did not get to its place. Something else is moving it.',
  FAILED: 'That did not work. Try again.'
};
const SYNC_ERRORS = new Set(['EMPTY_STEPS', 'BUSY', 'RX_BUF_OVERFLOW', 'MAX_STEPS_EXCEEDED', 'FLASH_WRITE_FAIL', 'INVALID_JSON']);

const PROTOCOL_LINE = /^(STAT|ACK|ERR|WARN|INFO|DONE|FAIL):/;
const BOOT_LINE = /^(ets [A-Z][a-z]{2} |rst:0x)/; // printed by the ESP32 itself when it restarts

const native = () => (typeof window !== 'undefined' && window.electronAPI?.connectSerial ? window.electronAPI : null);

export class SerialManager {
  /** passive: only listens. Used by the HUD, so just one window ever drives the port. */
  constructor({ passive = false } = {}) {
    this.passive = passive;
    this.isConnected = false;
    this.isReady = false; // true once the board has said something
    this.targetPort = storage.getItem(SAVED_PORT_KEY) || '';
    this.settingsMode = modeInfo(storage.getItem(INPUT_MODE_KEY)).id;
    // The one in use. A flow can have its own.
    this.mode = passive ? modeInfo(storage.getItem(ACTIVE_MODE_KEY) || this.settingsMode).id : this.settingsMode;
    this.switching = Promise.resolve();
    this.windowTarget = storage.getItem(WINDOW_TARGET_KEY) || ''; // for macros in the background
    this.limits = { ...DEFAULT_LIMITS };
    this.telemetry = { ...OFFLINE_TELEMETRY };

    this.connectedAt = 0;
    this.wantConnection = false; // false after a manual disconnect
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.noReplyTimer = null;
    this.infoPending = false;
    this.pendingSync = null;
    this.syncQueue = Promise.resolve();
    this.syncedPacket = null; // exactly what the board has loaded, if known
    this.pendingLive = null; // waiting for the board to enter live mode
    this.pendingRun = null;
    this.liveCalls = new Map(); // number -> waiting live command
    this.liveNumber = 0;

    // Web Serial (browser only)
    this.port = null;
    this.reader = null;
    this.writer = null;

    this.telemetryListeners = new Set();
    this.connectionListeners = new Set();
    this.logListeners = new Set();
    this.readyListeners = new Set();

    const api = native();
    if (api) {
      api.onSerialData((line) => this.handleIncomingLine(line));
      api.onSerialStatus((status) => this.handleStatus(status));
      if (passive) {
        storage.onChange(ACTIVE_MODE_KEY, (mode) => {
          this.mode = modeInfo(mode).id;
          this.notifyConnection();
        });
        api.getSerialStatus().then((status) => { if (status?.connected) this.handleStatus(status); }).catch(() => {});
      }
    }
  }

  // --- Subscriptions (each returns its own unsubscribe) ---
  onTelemetry(callback) {
    this.telemetryListeners.add(callback);
    callback(this.telemetry);
    return () => this.telemetryListeners.delete(callback);
  }

  onConnectionChange(callback) {
    this.connectionListeners.add(callback);
    callback(this.getConnection());
    return () => this.connectionListeners.delete(callback);
  }

  onLog(callback) {
    this.logListeners.add(callback);
    return () => this.logListeners.delete(callback);
  }

  // The board has started up and is listening
  onReady(callback) {
    this.readyListeners.add(callback);
    return () => this.readyListeners.delete(callback);
  }

  getConnection() {
    return {
      isConnected: this.isConnected,
      isReady: this.isReady,
      isReconnecting: !!this.reconnectTimer,
      port: this.targetPort,
      mode: this.mode,
      settingsMode: this.settingsMode,
      windowTarget: this.windowTarget,
      limits: this.limits
    };
  }

  get isBoard() { return this.mode === 'board'; }
  /** What the messages call the one that presses the keys */
  get who() { return this.isBoard ? t('The board') : t('The macro player'); }
  textOf(code) {
    const text = BOARD_ERRORS[code];
    if (!text) return undefined;
    return !this.isBoard && text.startsWith('The board') ? t(text).replace(t('The board'), this.who) : t(text);
  }

  notifyConnection() {
    const state = this.getConnection();
    this.connectionListeners.forEach((cb) => cb(state));
  }

  notifyTelemetry(data) {
    this.telemetry = { ...this.telemetry, ...data };
    this.telemetryListeners.forEach((cb) => cb(this.telemetry));
  }

  addLog(type, text, extra = {}) {
    const entry = { id: `${Date.now()}_${Math.random()}`, time: new Date().toLocaleTimeString(), type, text, ...extra };
    this.logListeners.forEach((cb) => cb(entry));
  }

  // --- Connection ---
  async listAvailablePorts() {
    const api = native();
    return api ? api.listPorts() : [];
  }

  setTargetPort(port) {
    this.targetPort = port;
    if (port) storage.setItem(SAVED_PORT_KEY, port);
    this.notifyConnection();
  }

  /** The mode of Settings, for macros and for flows without their own. `useMode` makes it count. */
  setSettingsMode(mode) {
    this.settingsMode = mode;
    storage.setItem(INPUT_MODE_KEY, mode);
    this.notifyConnection();
  }

  /** Someone else presses the keys from now on. Stops whatever runs. Without a mode: the one of Settings. */
  useMode(mode) {
    this.switching = this.switching.then(() => this.switchTo(modeInfo(mode || this.settingsMode).id)).catch((err) => console.error('[Mode]', err));
    return this.switching;
  }

  async switchTo(mode) {
    if (!native()) return;
    if (storage.getItem(ACTIVE_MODE_KEY) !== mode) storage.setItem(ACTIVE_MODE_KEY, mode);
    if (mode === this.mode) return;
    if (this.isActive()) await this.stopAndWait();
    this.wantConnection = false;
    this.stopReconnect();
    await native().disconnectSerial();
    this.mode = mode;
    this.notifyConnection();
    await this.autoConnect();
  }

  /** After a change of mode it takes a moment until there is an answer. False when there is none. */
  async whenReady(ms) {
    await this.switching;
    const deadline = Date.now() + ms;
    while (!(this.isReady && (this.isBoard || this.limits.fw)) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 30));
    return this.isReady;
  }

  setWindowTarget(process) {
    this.windowTarget = process;
    storage.setItem(WINDOW_TARGET_KEY, process);
    this.notifyConnection();
    this.aim(process);
  }

  /** In the background mode: the program that gets the keys */
  async aim(process) {
    if (this.mode === 'window' && this.isReady && !this.isActive()) await this.sendRaw(`AIM:${JSON.stringify({ process })}\n`, { silent: true });
  }

  /** Called once at startup: use the saved port, or a board that is plugged in, else wait for it */
  async autoConnect() {
    if (this.passive || !native()) return;
    this.wantConnection = true;
    if (!this.isBoard) {
      await this.connectHardware();
      return;
    }
    const ports = await this.listAvailablePorts();
    if (!this.wantConnection || this.isConnected) return;
    const saved = ports.find((p) => p.name === this.targetPort);
    const pick = saved || ports.find((p) => p.isRecommended);
    if (pick) await this.connectHardware(pick.name);
    else this.scheduleReconnect();
  }

  async connectHardware(portPath, { silent = false } = {}) {
    this.wantConnection = true;
    const api = native();
    if (!api) return this.connectWebSerial();

    const target = this.isBoard ? portPath || this.targetPort : portOfMode(this.mode);
    if (!target) {
      this.wantConnection = false;
      if (!silent) this.addLog('ERR', t('Cannot connect: no serial port selected.'));
      return false;
    }

    if (!silent) this.addLog('SYSTEM', this.isBoard ? t('Opening {0}...', target) : t('Mode: {0}', t(modeInfo(this.mode).name)));
    const res = await api.connectSerial(target).catch((err) => ({ success: false, error: err.message }));
    if (res?.success) {
      // Normally the status event has already arrived. After a page reload the port was still
      // open, so there was no event.
      if (!this.isConnected) this.handleStatus({ connected: true, port: res.port });
      return true;
    }

    if (!silent) {
      this.addLog('ERR', t('Failed to open {0}: {1}', target, res?.error || t('Unknown error')));
      if (/access denied/i.test(res?.error || '')) {
        this.addLog('SYSTEM', t('Another program is using this port. Close Arduino Serial Monitor or similar.'));
      }
    }
    if (this.wantConnection) this.scheduleReconnect();
    return false;
  }

  handleStatus(status) {
    const wasConnected = this.isConnected;
    this.isConnected = !!status.connected;
    this.connectedAt = this.isConnected ? Date.now() : 0;
    this.isReady = false;
    this.syncedPacket = null;
    this.infoPending = false;
    this.limits = { ...DEFAULT_LIMITS };
    clearTimeout(this.noReplyTimer);
    const lost = this.isBoard ? t('The connection to the board was lost.') : t('The macro player ended unexpectedly.');
    this.finishSync({ ok: false, error: lost });
    this.failLive(lost);
    this.finishRun();

    if (this.isConnected) {
      if (status.port && this.isBoard) {
        this.targetPort = status.port;
        if (!this.passive) storage.setItem(SAVED_PORT_KEY, status.port);
      }
      this.stopReconnect();
      if (this.isBoard) this.addLog('SYSTEM', t('Connected to {0} @ 115200 baud. Waiting for the board...', this.targetPort));
      if (!this.passive) {
        this.startHeartbeat();
        this.noReplyTimer = setTimeout(() => {
          this.addLog('ERR', this.isBoard ? t('{0} is open but nothing answers. Check that this is the ESP32 and that the firmware is flashed.', this.targetPort) : t('The macro player does not answer.'));
        }, NO_REPLY_WARNING_MS);
      }
    } else {
      this.stopHeartbeat();
      this.notifyTelemetry(OFFLINE_TELEMETRY); // nothing the board said before is true any more
      if (wasConnected) {
        this.addLog('SYSTEM', `${this.isBoard ? t('Hardware port disconnected') : t('The macro player ended')}${status.error ? `: ${status.error}` : ''}`);
      }
      if (this.wantConnection && !status.manual) this.scheduleReconnect();
    }
    this.notifyConnection();
  }

  scheduleReconnect() {
    if (this.passive || this.reconnectTimer) return;
    if (this.isBoard) this.addLog('SYSTEM', t('Waiting for {0}. It will connect by itself when it is available.', this.targetPort || t('an ESP32')));
    const attempt = async () => {
      const ports = this.isBoard ? await this.listAvailablePorts().catch(() => []) : [{ name: portOfMode(this.mode) }];
      const pick = ports.find((p) => (!this.isBoard || (this.targetPort ? p.name === this.targetPort : p.isRecommended)));
      if (this.wantConnection && !this.isConnected && pick) {
        await this.connectHardware(pick.name, { silent: true });
      }
      if (this.wantConnection && !this.isConnected) this.reconnectTimer = setTimeout(attempt, RECONNECT_MS);
      else this.stopReconnect();
    };
    this.reconnectTimer = setTimeout(attempt, RECONNECT_MS);
    this.notifyConnection();
  }

  stopReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  async disconnect() {
    this.wantConnection = false; // the user chose this, so do not reconnect
    this.stopReconnect();
    const api = native();
    if (api) await api.disconnectSerial();
    else await this.closeWebSerial();
    this.notifyConnection();
  }

  startHeartbeat() {
    this.stopHeartbeat();
    const beat = () => this.sendRaw('PING:HEARTBEAT\n', { silent: true });
    beat();
    this.heartbeatTimer = setInterval(beat, HEARTBEAT_MS);
  }

  stopHeartbeat() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  // --- Web Serial (when the page runs in Chrome or Edge instead of the desktop app) ---
  async connectWebSerial() {
    if (typeof navigator === 'undefined' || !('serial' in navigator)) {
      this.addLog('ERR', t('This browser cannot use serial ports. Use the desktop app, Chrome or Edge.'));
      return false;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      this.port = port;
      this.writer = port.writable.getWriter();
      this.handleStatus({ connected: true, port: 'USB' });
      this.readWebSerial(port);
      return true;
    } catch (err) {
      this.addLog('ERR', t('Web Serial connection failed: {0}', err.message));
      return false;
    }
  }

  async readWebSerial(port) {
    const decoder = new TextDecoder();
    let buffer = '';
    let error;
    try {
      this.reader = port.readable.getReader();
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.map((l) => l.trim()).filter(Boolean).forEach((l) => this.handleIncomingLine(l));
      }
    } catch (e) {
      error = e.message;
    }
    if (this.port === port) await this.closeWebSerial(error);
  }

  async closeWebSerial(error) {
    const { port, reader, writer } = this;
    if (!port) return;
    this.port = null;
    this.stopHeartbeat();
    try { await writer.write(new TextEncoder().encode('CMD:STOP\n')); } catch (e) {}
    try { await reader?.cancel(); } catch (e) {}
    try { reader?.releaseLock(); } catch (e) {}
    try { writer?.releaseLock(); } catch (e) {}
    try { await port.close(); } catch (e) {}
    this.reader = null;
    this.writer = null;
    this.handleStatus({ connected: false, manual: true, error });
  }

  // --- Receiving ---
  handleIncomingLine(line) {
    if (this.isReady && BOOT_LINE.test(line)) {
      // The board restarted by itself, so it no longer runs what we think it runs
      this.isReady = false;
      this.syncedPacket = null;
      this.finishSync({ ok: false, error: t('The board restarted.') });
      this.failLive(t('The board restarted.'));
      this.addLog('ERR', t('The board restarted unexpectedly.'), { notify: true });
      this.notifyTelemetry(OFFLINE_TELEMETRY);
      this.notifyConnection();
    }
    if (!this.isReady && this.isConnected && PROTOCOL_LINE.test(line)) this.handleBoardReady();
    if (line === 'ACK:PONG' || line === 'ACK:HEARTBEAT') return;
    if (line.startsWith('DONE:') || line.startsWith('FAIL:')) {
      const [number, code] = line.slice(5).split(' ');
      this.finishLiveCall(Number(number), code ? { ok: false, error: this.textOf(code) || t('{0} reported: {1}', this.who, code) } : { ok: true });
      return;
    }

    const sep = line.indexOf(':');
    const header = sep === -1 ? '' : line.slice(0, sep);
    const payload = line.slice(sep + 1);

    // The original firmware does not know CMD:INFO. That answer is expected, not a problem.
    if (this.infoPending && header === 'ERR' && payload === 'UNKNOWN_CMD') {
      this.infoPending = false;
      return;
    }

    this.addLog(header === 'ERR' ? 'ERR' : 'RX', line, { isStatus: header === 'STAT' });

    if (header === 'STAT') {
      try {
        const data = JSON.parse(payload);
        this.notifyTelemetry({
          state: data.st || 'idle',
          step: data.step || 0,
          total: data.total || 0,
          loop: data.loop || 0,
          target: data.target || 0,
          j_ms: data.j_ms || 0,
          ble: data.ble ?? 0
        });
      } catch (e) {
        this.addLog('ERR', t('Unreadable status: {0}', payload));
      }
    } else if (header === 'INFO') {
      this.infoPending = false;
      try {
        const info = JSON.parse(payload);
        this.limits = {
          fw: info.fw || null,
          rx: Number(info.rx) || DEFAULT_LIMITS.rx,
          maxSteps: Number(info.maxSteps) || DEFAULT_LIMITS.maxSteps,
          live: !!info.live // can move the mouse and run flows
        };
        this.notifyConnection();
      } catch (e) {}
    } else if (header === 'ACK') {
      if (payload === 'RUN_OK') {
        this.notifyTelemetry({ state: 'run', step: 1, loop: 0 });
        this.finishRun();
      }
      else if (payload === 'STOP_OK') this.notifyTelemetry({ state: 'stop' });
      else if (payload === 'LIVE_OK') {
        this.notifyTelemetry({ state: 'live' });
        this.finishLiveStart({ ok: true });
      }
      else if (payload === 'PAUSE_OK') this.notifyTelemetry({ state: 'pause' });
      else if (payload === 'RESUME_OK') this.notifyTelemetry({ state: 'run' });
      else if (payload === 'SYNC_OK') this.finishSync({ ok: true });
    } else if (header === 'ERR') {
      const error = this.textOf(payload) || t('{0} reported: {1}', this.who, payload);
      this.finishRun();
      if (this.pendingLive) this.finishLiveStart({ ok: false, error });
      else if (SYNC_ERRORS.has(payload) && this.pendingSync) this.finishSync({ ok: false, error });
      else if (BOARD_ERRORS[payload]) this.addLog('ERR', error, { notify: true });
    } else if (header === 'WARN' && payload === 'KILL_SWITCH') {
      this.notifyTelemetry({ state: 'stop' });
      if (Date.now() - this.connectedAt < PORT_OPEN_PULSE_MS) {
        this.addLog('SYSTEM', t('The BOOT line changed while the port was opening. This is normal.'));
      } else {
        this.addLog('ERR', t('Stopped with the BOOT button on the board.'), { notify: true });
      }
    } else if (header === 'WARN' && payload.includes('IDLE')) {
      this.addLog('ERR', t('Safety stop: {0} heard nothing from the app for 2 seconds.', this.isBoard ? t('the board') : t('the macro player')), { notify: true });
      this.notifyTelemetry({ state: 'idle' });
    }
  }

  // Opening the port restarts most ESP32 boards, and anything sent before they have started is
  // lost. So wait for the first line from the board before sending commands or macros.
  handleBoardReady() {
    this.isReady = true;
    clearTimeout(this.noReplyTimer);
    this.notifyConnection();
    if (this.passive) return;
    this.addLog('SYSTEM', t('{0} is ready.', this.who));
    this.aim(this.windowTarget);
    this.infoPending = true;
    this.sendRaw('CMD:INFO\n', { silent: true });
    this.sendCommand('STATUS');
    // Leave time for the INFO answer, so size limits are known before the first sync
    setTimeout(() => {
      if (this.isReady) this.readyListeners.forEach((cb) => cb());
    }, 250);
  }

  // --- Sending ---
  async sendRaw(packet, { silent = false } = {}) {
    if (!silent) this.addLog('TX', packet.trim());
    let error = null;

    const api = native();
    if (api) {
      const res = await api.sendSerial(packet).catch((err) => ({ success: false, error: err.message }));
      if (!res.success) error = res.error;
    } else if (this.writer) {
      try {
        await this.writer.write(new TextEncoder().encode(packet));
      } catch (err) {
        error = err.message;
      }
    } else {
      error = t('Hardware not connected');
    }

    if (error && !silent) this.addLog('ERR', t('Send error: {0}', error));
    return !error;
  }

  // The state on screen changes when the board confirms, so it always shows what really happens
  sendCommand(cmd) {
    return this.sendRaw(`CMD:${cmd}\n`);
  }

  isActive() {
    return ['run', 'pause', 'live'].includes(this.telemetry.state);
  }

  /** Starts the loaded macro. In MuMu it takes a moment until it really runs. */
  async run() {
    if (this.mode === 'window') await this.aim(this.windowTarget);
    const isStarted = this.mode !== 'mumu' ? null : new Promise((resolve) => {
      const timer = setTimeout(() => this.finishRun(), MUMU_START_TIMEOUT_MS);
      this.pendingRun = { resolve, timer };
    });
    await this.sendCommand('RUN');
    await isStarted;
  }

  finishRun() {
    if (!this.pendingRun) return;
    clearTimeout(this.pendingRun.timer);
    this.pendingRun.resolve();
    this.pendingRun = null;
  }

  /** Stops the macro and waits (up to a second) until the board says it has stopped */
  async stopAndWait() {
    await this.sendCommand('STOP');
    const deadline = Date.now() + 1000;
    while (this.isActive() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    return !this.isActive();
  }

  unstickKeys() {
    this.addLog('SYSTEM', t('Releasing all keys...'));
    return this.sendCommand('UNSTICK');
  }

  isSynced(profile) {
    return this.syncedPacket !== null && this.syncedPacket === buildSyncPacket(profile).packet;
  }

  /** Sends the macro and waits for the board to confirm. Resolves to { ok, error }. */
  syncProfile(profile) {
    const result = this.syncQueue.then(() => this.runSync(profile));
    this.syncQueue = result.catch(() => {});
    return result;
  }

  async runSync(profile) {
    if (!this.isReady) return { ok: false, error: this.isBoard ? t('The board is not connected.') : t('The macro player is not running.') };
    if (usesMouse(profile)) return { ok: false, error: t('Macros with mouse steps are not kept on the board.') };
    if (this.isSynced(profile)) return { ok: true, unchanged: true };
    if (this.isActive()) return { ok: false, error: this.textOf('BUSY') };
    const check = analyzeProfile(profile, this.limits);
    if (!check.ok) return { ok: false, error: check.errors[0] };

    const { packet } = buildSyncPacket(profile);
    const done = new Promise((resolve) => {
      const timer = setTimeout(() => this.finishSync({ ok: false, error: t('{0} did not confirm the macro.', this.who) }), SYNC_TIMEOUT_MS);
      this.pendingSync = { resolve, timer };
    });
    this.syncedPacket = null;
    if (!(await this.sendRaw(packet))) this.finishSync({ ok: false, error: t('The macro could not be sent.') });

    const result = await done;
    if (result.ok) this.syncedPacket = packet;
    return result;
  }

  // --- Live commands (flows): the app decides every key press and mouse movement itself ---

  /** Switches the board to live mode. Nothing is written to its flash. Resolves to { ok, error }. */
  async startLive() {
    if (!this.isReady) return { ok: false, error: this.isBoard ? t('Connect the ESP32 first.') : t('The macro player is not running.') };
    if (!this.limits.live) return { ok: false, error: t('The board needs firmware 2.2.0 or newer for flows and mouse steps.') };
    if (this.isActive() || this.pendingLive) return { ok: false, error: this.textOf('BUSY') };
    await this.syncQueue; // a macro may still be on its way to the board
    const done = new Promise((resolve) => {
      const timer = setTimeout(() => this.finishLiveStart({ ok: false, error: t('{0} did not answer.', this.who) }), this.mode === 'mumu' ? MUMU_START_TIMEOUT_MS : LIVE_START_TIMEOUT_MS);
      this.pendingLive = { resolve, timer };
    });
    if (!(await this.sendCommand('LIVE'))) this.finishLiveStart({ ok: false, error: t('{0} could not be reached.', this.who) });
    return done;
  }

  finishLiveStart(result) {
    if (!this.pendingLive) return;
    const { resolve, timer } = this.pendingLive;
    this.pendingLive = null;
    clearTimeout(timer);
    resolve(result);
  }

  /** One key or mouse action. Resolves to { ok, error } once the board has done it. */
  live(action, a = 0, b = 0) {
    const number = (this.liveNumber += 1);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finishLiveCall(number, { ok: false, error: t('{0} did not answer.', this.who) }), LIVE_TIMEOUT_MS);
      this.liveCalls.set(number, { resolve, timer });
      this.sendRaw(`DO:${number} ${action} ${a} ${b}\n`, { silent: true }).then((isSent) => {
        if (!isSent) this.finishLiveCall(number, { ok: false, error: t('{0} could not be reached.', this.who) });
      });
    });
  }

  finishLiveCall(number, result) {
    const call = this.liveCalls.get(number);
    if (!call) return;
    this.liveCalls.delete(number);
    clearTimeout(call.timer);
    call.resolve(result);
  }

  failLive(error) {
    this.finishLiveStart({ ok: false, error });
    for (const number of [...this.liveCalls.keys()]) this.finishLiveCall(number, { ok: false, error });
  }

  finishSync(result) {
    if (!this.pendingSync) return;
    const { resolve, timer } = this.pendingSync;
    this.pendingSync = null;
    clearTimeout(timer);
    resolve(result);
  }
}

const isOverlayWindow = typeof window !== 'undefined' && window.location?.search.includes('overlay=true');
export const serialManager = new SerialManager({ passive: isOverlayWindow });
