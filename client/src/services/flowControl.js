// The one flow that can run at a time, connected to the real screen and to whoever presses the keys.
import { FlowRunner } from './flowRunner.js';
import { LiveControl, ask, handsFor } from './liveControl.js';
import { serialManager } from './serialManager.js';
import { isHiddenMode } from './inputMode.js';
import { storage } from './storage.js';
import { t } from './language.js';

const MAX_LOG = 300;
const api = () => window.electronAPI?.flow;

const screenEyes = (mode) => ({
  front: (process) => ask('front', { process, mode }),
  find: (query) => ask('find', { ...query, mode }),
  read: (query) => ask('read', { ...query, mode }),
  live: (query) => ask('live', { ...query, mode }),
  liveState: (query) => ask('liveState', query),
  liveStop: () => ask('liveStop'),
  cursor: () => ask('cursor'),
  at: (x, y) => ask('at', { x, y })
});

const nothing = async () => {};
const dryHands = { isDry: true, start: nothing, key: nothing, move: nothing, button: nothing, wheel: nothing, release: nothing, stop: nothing };

// The second mouse is not the one Windows knows, and nothing can be in its way
const hiddenEyes = (mode, mouse) => {
  const eyes = screenEyes(mode);
  let window = null;
  return {
    ...eyes,
    front: async (process) => (window = await eyes.front(process)),
    cursor: async () => (mouse.x === undefined ? { x: Math.round(window.x + window.w / 2), y: Math.round(window.y + window.h / 2) } : { ...mouse }),
    at: async (x, y) => {
      const isInside = x >= window.x && y >= window.y && x < window.x + window.w && y < window.y + window.h;
      return isInside ? { process: window.process } : { process: '', isOutside: true };
    }
  };
};

/** MuMu has no window to choose, so a flow without one can run there too */
export const modeOf = (flow) => flow.mode || serialManager.settingsMode;
export const flowForMode = (flow, mode) => (mode === 'mumu' ? { ...flow, process: 'MuMu' } : flow);

/** Keep what each run looked like? */
const RECORD_KEY = 'macro_control_record_runs';
export const recordSetting = {
  get: () => storage.getItem(RECORD_KEY) === 'true',
  set: (isOn) => storage.setItem(RECORD_KEY, isOn ? 'true' : 'false')
};

const IDLE = { isActive: false, isDry: false, inputMode: '', recordingId: null, flowId: null, name: '', process: '', mode: 'idle', blockId: null, round: 0, startedAt: 0, endedAt: 0 };

class FlowControl extends LiveControl {
  lines = [];

  news() { return [this.state, this.lines]; }

  log(entry) {
    this.lines = [...this.lines.slice(1 - MAX_LOG), { ...entry, id: `${Date.now()}_${Math.random()}`, time: new Date().toLocaleTimeString() }];
    api()?.note(entry.text);
    if (this.state.recordingId) api().recEvent({ type: entry.type, text: entry.text, blockId: entry.blockId });
    this.notify();
  }

  clearLog() {
    this.lines = [];
    this.notify();
  }

  /** A recording is a help, so a run goes on without it */
  async startRecording(flow, mode, by) {
    try {
      return (await ask('recStart', { process: flow.process, mode, flow, by })).id;
    } catch (err) {
      this.log({ type: 'skip', text: t('This run is not recorded: {0}', err.message), blockId: null });
      return null;
    }
  }

  /** Resolves when the flow has ended: { ok, text, recordingId } */
  async start(flow, { profiles, isDry = false, mode = modeOf(flow), isRecorded = recordSetting.get(), by = 'user' }) {
    if (this.runner) return { ok: false, text: t('A flow is already running.') };
    const mouse = {};
    const toRun = flowForMode(flow, mode);
    this.runner = new FlowRunner({
      eyes: isHiddenMode(mode) ? hiddenEyes(mode, mouse) : screenEyes(mode),
      hands: isDry ? dryHands : handsFor(mode, toRun.process, mouse),
      profiles,
      onLog: (entry) => this.log(entry),
      onChange: (change) => {
        this.state = { ...this.state, ...change };
        this.notify();
      }
    });
    this.lines = [];
    this.state = { ...IDLE, isActive: true, isDry, flowId: flow.id, name: flow.name, process: flow.process, inputMode: mode, mode: 'run', startedAt: Date.now() };
    if (isRecorded) this.state = { ...this.state, recordingId: await this.startRecording(toRun, mode, by) };
    this.log({ type: 'start', text: isDry ? t('Trying it out. Nothing is really pressed or clicked.') : t('Started.'), blockId: null });
    api().setRunning(true);
    let result = { ok: false, text: '' };
    try {
      result = await this.runner.run(toRun);
      return { ...result, recordingId: this.state.recordingId };
    } finally {
      if (this.state.recordingId) await api().recStop({ result: result.text, isOk: result.ok });
      this.runner = null;
      // Which flow it was, its rounds and its time stay on the Run page
      this.state = { ...this.state, isActive: false, mode: 'idle', blockId: null, endedAt: Date.now() };
      this.notify();
      api().setRunning(false);
    }
  }
}

export const flowControl = new FlowControl(IDLE);
