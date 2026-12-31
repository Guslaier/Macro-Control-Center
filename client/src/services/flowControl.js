// The one flow that can run at a time, connected to the real screen and to whoever presses the keys.
import { FlowRunner } from './flowRunner.js';
import { LiveControl, ask, handsFor } from './liveControl.js';
import { serialManager } from './serialManager.js';
import { isHiddenMode } from './inputMode.js';
import { t } from './language.js';

const MAX_LOG = 300;
const api = () => window.electronAPI?.flow;

const screenEyes = {
  front: (process) => ask('front', { process }),
  find: (query) => ask('find', query),
  cursor: () => ask('cursor'),
  at: (x, y) => ask('at', { x, y })
};

const nothing = async () => {};
const dryHands = { isDry: true, start: nothing, key: nothing, move: nothing, button: nothing, wheel: nothing, release: nothing, stop: nothing };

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

class FlowControl extends LiveControl {
  lines = [];

  news() { return [this.state, this.lines]; }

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
      hands: isDry ? dryHands : handsFor(mode, toRun.process, mouse),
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
}

export const flowControl = new FlowControl(IDLE);
