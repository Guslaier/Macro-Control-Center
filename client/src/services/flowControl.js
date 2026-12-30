// The one flow that can run at a time, connected to the real screen and the real board.
import { FlowEnd, FlowRunner } from './flowRunner.js';
import { serialManager } from './serialManager.js';

const MAX_LOG = 300;
const api = () => window.electronAPI?.flow;

// Finder calls answer { ok, result } or { ok: false, code, error }
async function ask(name, query) {
  const answer = await api()[name](query);
  if (!answer.ok) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer.result;
}

const eyes = {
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

const IDLE = { isActive: false, isDry: false, flowId: null, name: '', mode: 'idle', blockId: null, round: 0, startedAt: 0 };

class FlowControl {
  constructor() {
    this.state = IDLE;
    this.lines = [];
    this.runner = null;
    this.listeners = new Set();
    // The BOOT button, the kill switch, the safety stop and a pulled cable all end live mode
    serialManager.onTelemetry(({ state }) => {
      if (this.isLive && state !== 'live') this.runner?.stop('The board stopped.', false);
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
    this.notify();
  }

  clearLog() {
    this.lines = [];
    this.notify();
  }

  /** Resolves when the flow has ended: { ok, text } */
  async start(flow, { profiles, isDry = false }) {
    if (this.runner) return { ok: false, text: 'A flow is already running.' };
    this.runner = new FlowRunner({
      eyes,
      hands: isDry ? dryHands : boardHands,
      profiles,
      onLog: (entry) => this.log(entry),
      onChange: (change) => {
        this.state = { ...this.state, ...change };
        this.notify();
      }
    });
    this.lines = [];
    this.state = { ...IDLE, isActive: true, isDry, flowId: flow.id, name: flow.name, mode: 'run', startedAt: Date.now() };
    this.log({ type: 'start', text: isDry ? 'Trying it out. Nothing is really pressed or clicked.' : 'Started.', blockId: null });
    api().setRunning(true);
    try {
      return await this.runner.run(flow);
    } finally {
      this.runner = null;
      this.state = IDLE;
      this.notify();
      api().setRunning(false);
    }
  }

  stop(message = 'Stopped.') { this.runner?.stop(message); }
  pause() { this.runner?.pause(); }
  resume() { this.runner?.resume(); }
}

export const flowControl = new FlowControl();
