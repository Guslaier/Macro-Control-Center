// What flows and macros with mouse steps have in common: the app sends every key press and mouse
// movement itself, to the board or to whoever stands in for it.
import { FlowEnd } from './flowRunner.js';
import { serialManager } from './serialManager.js';
import { t } from './language.js';

const STOP_TIMEOUT_MS = 3000;

// Finder calls answer { ok, result } or { ok: false, code, error }
export async function ask(name, query) {
  const answer = await window.electronAPI.flow[name](query);
  if (!answer.ok) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer.result;
}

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

// Without a board the mouse can be put exactly where it should be
const exactHands = (process, mouse, mode) => ({
  ...boardHands,
  showsWay: mode === 'pc', // the board moves the real mouse too, but it is slow enough by itself
  start: async () => {
    await serialManager.aim(process);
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

/** `process` is the window to work in, `mouse` is told where a second mouse is */
export const handsFor = (mode, process, mouse) => (mode === 'board' ? boardHands : exactHands(process, mouse, mode));

export class LiveControl {
  constructor(state) {
    this.state = state;
    this.runner = null;
    this.listeners = new Set();
    // The BOOT button, the kill switch, the safety stop and a pulled cable all end live mode
    serialManager.onTelemetry(({ state: board }) => {
      if (this.isLive && board !== 'live') this.runner?.stop(t('{0} stopped.', serialManager.who), false);
      this.isLive = board === 'live';
    });
  }

  /** What listeners are told */
  news() { return [this.state]; }

  subscribe(callback) {
    this.listeners.add(callback);
    callback(...this.news());
    return () => this.listeners.delete(callback);
  }

  notify() { this.listeners.forEach((cb) => cb(...this.news())); }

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
