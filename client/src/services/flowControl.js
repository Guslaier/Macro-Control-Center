// The one flow that can run at a time, connected to the real screen and to whoever presses the keys.
import { FlowEnd, FlowRunner } from './flowRunner.js';
import { serialManager } from './serialManager.js';
import { isHiddenMode } from './inputMode.js';
import { t } from './language.js';

const MAX_LOG = 300;
const STOP_TIMEOUT_MS = 3000;
const api = () => window.electronAPI?.flow;

// Finder calls answer { ok, result } or { ok: false, code, error }
async function ask(name, query) {
  const answer = await api()[name](query);
  if (!answer.ok) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer.result;
}

const screenEyes = {
  front: (process) => ask('front', { process }),
  find: (query) => ask('find', query),
  cursor: () => ask('cursor'),
  at: (x, y) => ask('at', { x, y })
};

const must = (result) => { if (!result.ok) throw new FlowEnd(result.error); };
const boardHands = {
  isDry: false,
  start: async () => must(await serialManager.startLive()),
  key: async (code, isDown) => must(await serialManager.live(isDown ? 'KDOWN' : 'KUP', code)),
  move: async (dx, dy) => must(await serialManager.live('MOVE', dx, dy)),
  button: async (code, isDown) => must(await serialManager.live(isDown ? 'MDOWN' : 'MUP', code)),
  wheel: async (amount) => must(await serialManager.live('WHEEL', amount)),
  release: () => serialManager.sendCommand('UNSTICK'),
  // Always sent: after a lost answer the board may still be holding something
  stop: () => serialManager.sendCommand('STOP')
};
const nothing = async () => {};
const dryHands = { isDry: true, start: nothing, key: nothing, move: nothing, button: nothing, wheel: nothing, release: nothing, stop: nothing };

// Without a board the mouse can be put exactly where it should be
const exactHands = (flow, mouse, mode) => ({
  ...boardHands,
  showsWay: mode === 'pc', // the board moves the real mouse too, but it is slow enough by itself
  start: async () => {
    await serialManager.aim(flow.process);
    must(await serialManager.startLive());
  },
  moveTo: async (x, y) => {
    must(await serialManager.live('MOVETO', x, y));
    Object.assign(mouse, { x, y });
  },
  passBy: async (x, y) => {
    must(await serialManager.live('PASSBY', x, y));
    Object.assign(mouse, { x, y });
  }
});

// The second mouse is not the one Windows knows, and nothing can be in its way
const hiddenEyes = (mouse) => {
  let window = null;
  return {
    ...screenEyes,
    front: async (process) => (window = await screenEyes.front(process)),
    cursor: async () => (mouse.x === undefined ? { x: Math.round(window.x + window.w / 2), y: Math.round(window.y + window.h / 2) } : { ...mouse }),
    at: async (x, y) => {
      const isInside = x >= window.x && y >= window.y && x < window.x + window.w && y < window.y + window.h;
      return isInside ? { process: window.process } : { process: '', isOutside: true };
    }
  };
};

/** MuMu has no window to choose, so a flow without one can run there too */
export const flowForMode = (flow, mode) => (mode === 'mumu' ? { ...flow, process: 'MuMu' } : flow);

const IDLE = { isActive: false, isDry: false, flowId: null, name: '', process: '', mode: 'idle', blockId: null, round: 0, startedAt: 0, endedAt: 0 };

class FlowControl {
  constructor() {
    this.state = IDLE;
    this.lines = [];
    this.runner = null;
    this.listeners = new Set();
    // The BOOT button, the kill switch, the safety stop and a pulled cable all end live mode
    serialManager.onTelemetry(({ state }) => {
      if (this.isLive && state !== 'live') this.runner?.stop(t('{0} stopped.', serialManager.who), false);
      this.isLive = state === 'live';
    });
  }

  subscribe(callback) {
    this.listeners.add(callback);
    callback(this.state, this.lines);
    return () => this.listeners.delete(callback);
  }

  notify() { this.listeners.forEach((cb) => cb(this.state, this.lines)); }

  log(entry) {
    this.lines = [...this.lines.slice(1 - MAX_LOG), { ...entry, id: `${Date.now()}_${Math.random()}`, time: new Date().toLocaleTimeString() }];
    api()?.note(entry.text);
    this.notify();
  }

  clearLog() {
    this.lines = [];
    this.notify();
  }

  /** Resolves when the flow has ended: { ok, text } */
  async start(flow, { profiles, isDry = false }) {
    if (this.runner) return { ok: false, text: t('A flow is already running.') };
    const { mode } = serialManager;
    const mouse = {};
    const toRun = flowForMode(flow, mode);
    this.runner = new FlowRunner({
      eyes: isHiddenMode(mode) ? hiddenEyes(mouse) : screenEyes,
      hands: isDry ? dryHands : mode === 'board' ? boardHands : exactHands(toRun, mouse, mode),
      profiles,
      onLog: (entry) => this.log(entry),
      onChange: (change) => {
        this.state = { ...this.state, ...change };
        this.notify();
      }
    });
    this.lines = [];
    this.state = { ...IDLE, isActive: true, isDry, flowId: flow.id, name: flow.name, process: flow.process, mode: 'run', startedAt: Date.now() };
    this.log({ type: 'start', text: isDry ? t('Trying it out. Nothing is really pressed or clicked.') : t('Started.'), blockId: null });
    api().setRunning(true);
    try {
      return await this.runner.run(toRun);
    } finally {
      this.runner = null;
      // Which flow it was, its rounds and its time stay on the Run page
      this.state = { ...this.state, isActive: false, mode: 'idle', blockId: null, endedAt: Date.now() };
      this.notify();
      api().setRunning(false);
    }
  }

  stop(message = t('Stopped.')) { this.runner?.stop(message); }

  /** False when it is still running after a while */
  async stopAndWait() {
    this.stop();
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (this.runner && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    return !this.runner;
  }

  pause() { this.runner?.pause(); }
  resume() { this.runner?.resume(); }
}

export const flowControl = new FlowControl();
