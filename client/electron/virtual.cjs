// Runs VirtualBoard.exe, which stands in for the ESP32. To the rest of the app it is one more port
// ("virtual:pc", "virtual:window" or "virtual:mumu") with the same methods as SerialLink.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { isCompetitiveApp } = require('./mumu.cjs');
const { t } = require('./language.cjs');

const EXE = path.join(__dirname, 'bin/VirtualBoard.exe');
const PREFIX = 'virtual:';
const MODES = ['pc', 'window', 'mumu'];
const CLOSE_TIMEOUT_MS = 1500;
const APP_CHECK_MS = 5000; // while something runs in MuMu: which app is in front

const isVirtual = (port) => typeof port === 'string' && port.startsWith(PREFIX);

class VirtualLink {
  constructor({ onData, onStatus, mumu, blocked }) {
    this.onData = onData;
    this.onStatus = onStatus;
    this.mumu = mumu;
    this.blocked = blocked; // regular expression of programs it never plays
    this.child = null;
    this.mode = null;
    this.stops = 0;
    this.isActive = false; // something is running or paused
    this.appTimer = null;
  }

  get isOpen() { return !!this.child; }

  async connect(port) {
    const mode = String(port).slice(PREFIX.length);
    if (!MODES.includes(mode)) return { success: false, error: 'Unknown mode' };
    if (this.child && this.mode === mode) return { success: true, port, alreadyOpen: true };
    await this.disconnect();
    if (!fs.existsSync(EXE)) return { success: false, error: t('VirtualBoard.exe is missing from the app folder. An antivirus program may have removed it.') };

    // detached: otherwise Windows ends it together with a killed app, before it can release what it holds.
    // It ends by itself as soon as its input is closed.
    const child = spawn(EXE, ['--mode', mode, '--blocked', this.blocked.source], { detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    this.mode = mode;
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child !== child || !line) return;
      if (line.startsWith('STAT:')) this.watchApp(/"st":"(run|pause|live)"/.test(line));
      this.onData(line);
    });
    const gone = (error) => {
      if (this.child !== child) return; // we closed it ourselves
      this.child = null;
      this.watchApp(false);
      console.error('[Virtual] Stopped unexpectedly:', error);
      this.onStatus({ connected: false, manual: false, error });
    };
    child.on('exit', (code) => gone(`exit code ${code}`));
    child.on('error', (err) => gone(err.message));

    this.onStatus({ connected: true, port });
    this.aim().catch(() => {});
    return { success: true, port };
  }

  /** It releases everything and ends by itself as soon as its input is closed */
  async disconnect() {
    const { child } = this;
    if (!child) return;
    this.child = null;
    this.stops += 1;
    this.watchApp(false);
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill(); } catch (e) {}
        resolve();
      }, CLOSE_TIMEOUT_MS);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.stdin.end('CMD:STOP\n');
    });
    this.onStatus({ connected: false, manual: true });
  }

  write(text) {
    if (!this.child) return false;
    this.child.stdin.write(text);
    return true;
  }

  async send(packet) {
    if (!this.child) return { success: false, error: 'Not started' };
    const command = packet.trim();
    if (command === 'CMD:STOP') this.stops += 1;
    if (this.mode === 'mumu' && ['CMD:RUN', 'CMD:LIVE', 'CMD:RESUME'].includes(command)) {
      this.startInMuMu(command).catch((err) => {
        console.error('[Virtual]', err);
        this.onData('ERR:NO_PLAYER');
      });
      return { success: true };
    }
    this.write(packet);
    return { success: true };
  }

  /** Looks up the player and what is open in it, right before anything is pressed there */
  async startInMuMu(command) {
    const { child, stops } = this;
    const { player, app, root } = await this.mumu.look();
    if (this.child !== child) return;
    if (this.stops !== stops) this.onData('ERR:NOT_LIVE'); // stopped in the meantime
    else if (!player) this.onData('ERR:NO_PLAYER');
    else if (isCompetitiveApp(app)) this.onData('ERR:BLOCKED');
    else {
      if (command !== 'CMD:RESUME') this.write(`AIM:${JSON.stringify({ root, player: player.index, window: player.window, screen: player.screen })}\n`);
      this.write(`${command}\n`);
    }
  }

  watchApp(isActive) {
    this.isActive = isActive;
    if (!isActive || this.mode !== 'mumu') {
      clearInterval(this.appTimer);
      this.appTimer = null;
    } else if (!this.appTimer) {
      this.appTimer = setInterval(async () => {
        const app = await this.mumu.appInFront();
        if (!this.appTimer || !isCompetitiveApp(app)) return;
        this.stopNow();
        this.onData('ERR:BLOCKED');
      }, APP_CHECK_MS);
    }
  }

  /** Tells the helper which player to use, so that its status is right while nothing runs */
  async aim() {
    if (this.mode !== 'mumu') return;
    await this.mumu.list();
    const { root, player } = await this.mumu.source();
    if (this.mode === 'mumu' && !this.isActive) this.write(`AIM:${JSON.stringify({ root, player, window: 0, screen: 0 })}\n`);
  }

  stopNow() {
    this.stops += 1;
    return this.write('CMD:STOP\n');
  }
}

module.exports = { VirtualLink, isVirtual };
