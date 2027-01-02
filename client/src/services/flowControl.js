// The one flow that can run at a time, connected to the real screen and to whoever presses the keys.
import { FlowRunner } from './flowRunner.js';
import { LiveControl, ask, handsFor } from './liveControl.js';
import { serialManager } from './serialManager.js';
import { isHiddenMode } from './inputMode.js';
import { storage } from './storage.js';
import { alertAtEnd, showAlert } from './alerts.js';
import { counterNames } from './flowModel.js';
import { runHistory } from './runHistory.js';
import { t } from './language.js';

const MAX_LOG = 300;
const JUST_TOLD_MS = 3000;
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

/** What is kept of how a run looked: "all" of it, the "last" half minute when something goes wrong, or "none" */
const RECORD_KEY = 'macro_control_record_runs';
const KEEPS = { all: 'true', none: 'none' }; // "true" is from when there was only all or nothing
export const recordSetting = {
  get: () => Object.keys(KEEPS).find((what) => KEEPS[what] === storage.getItem(RECORD_KEY)) || 'last',
  set: (what) => storage.setItem(RECORD_KEY, KEEPS[what] || what)
};

const IDLE = { isActive: false, isDry: false, inputMode: '', recordingId: null, keeps: 'none', clips: 0, flowId: null, name: '', process: '', mode: 'idle', blockId: null, round: 0, startedAt: 0, endedAt: 0 };

class FlowControl extends LiveControl {
  lines = [];

  news() { return [this.state, this.lines]; }

  log(entry) {
    this.lines = [...this.lines.slice(1 - MAX_LOG), { ...entry, id: `${Date.now()}_${Math.random()}`, time: new Date().toLocaleTimeString() }];
    api()?.note(entry.text);
    if (this.state.keeps !== 'none') api().recEvent({ type: entry.type, text: entry.text, blockId: entry.blockId });
    this.notify();
  }

  /** Whoever asks for it knows that it stops */
  stop(message) {
    this.isAsked = true;
    super.stop(message);
  }

  /** Somebody who looks at another window does not see that nothing goes on there */
  tellEnd(flow, { ok, text }) {
    const isWatched = globalThis.document?.hasFocus?.();
    if (this.isAsked || isWatched || !alertAtEnd.get() || Date.now() - this.toldAt < JUST_TOLD_MS) return;
    showAlert({ title: flow.name, text, kind: ok ? 'info' : 'error' });
  }

  clearLog() {
    this.lines = [];
    this.notify();
  }

  /** A recording is a help, so a run goes on without it */
  async startRecording(flow, mode, by, keeps) {
    try {
      const { id } = await ask('recStart', { process: flow.process, mode, flow, by, isLookBack: keeps === 'last' });
      return { keeps, recordingId: id };
    } catch (err) {
      this.log({ type: 'skip', text: t('This run is not recorded: {0}', err.message), blockId: null });
      return {};
    }
  }

  /** Saves the last half minute of the run that goes on. Resolves to whether that worked. */
  async clip(why) {
    if (!this.state.isActive) return false;
    if (this.state.keeps === 'none') {
      this.log({ type: 'skip', text: t('No pictures were kept, because that is switched off.'), blockId: null });
      return false;
    }
    try {
      const saved = await ask('recClip', { why });
      if (!saved) return false;
      if (saved.isNew) this.state = { ...this.state, clips: this.state.clips + 1 };
      this.log({ type: 'note', text: this.state.recordingId ? t('Marked in the recording: {0}', why) : t('Saved how the last half minute looked: {0}', why), blockId: null });
      return true;
    } catch (err) {
      this.log({ type: 'skip', text: t('The pictures could not be saved: {0}', err.message), blockId: null });
      return false;
    }
  }

  remember(flow, { ok, text }, by) {
    const { startedAt, endedAt, round, values = {}, inputMode, recordingId, clips } = this.state;
    const counts = Object.fromEntries(counterNames(flow).filter((name) => name in values).map((name) => [name, values[name]]));
    runHistory.add({ flowId: flow.id, name: flow.name, by, mode: inputMode, startedAt, endedAt, rounds: round, isOk: ok, text, counts, clips, recordingId });
  }

  /** Resolves when the flow has ended: { ok, text, recordingId } */
  async start(flow, { profiles, isDry = false, mode = modeOf(flow), keeps = recordSetting.get(), by = 'user', isListed = true }) {
    if (this.runner) return { ok: false, text: t('A flow is already running.') };
    this.isAsked = false;
    this.toldAt = -Infinity;
    const mouse = {};
    const toRun = flowForMode(flow, mode);
    this.runner = new FlowRunner({
      eyes: isHiddenMode(mode) ? hiddenEyes(mode, mouse) : screenEyes(mode),
      hands: isDry ? dryHands : handsFor(mode, toRun.process, mouse),
      profiles,
      onLog: (entry) => this.log(entry),
      onAlert: ({ text, hasSound }) => {
        this.toldAt = Date.now();
        showAlert({ title: flow.name, text, hasSound });
      },
      onClip: (why) => this.clip(why || t('Saved by the flow')),
      onChange: (change) => {
        this.state = { ...this.state, ...change };
        this.notify();
      }
    });
    this.lines = [];
    this.state = { ...IDLE, isActive: true, isDry, flowId: flow.id, name: flow.name, process: flow.process, inputMode: mode, mode: 'run', startedAt: Date.now() };
    if (keeps !== 'none') this.state = { ...this.state, ...(await this.startRecording(toRun, mode, by, keeps)) };
    this.log({ type: 'start', text: isDry ? t('Trying it out. Nothing is really pressed or clicked.') : t('Started.'), blockId: null });
    api().setRunning(true);
    let result = { ok: false, text: '' };
    try {
      result = await this.runner.run(toRun);
      return { ...result, recordingId: this.state.recordingId };
    } finally {
      if (!result.ok && !this.isAsked && !isDry && this.state.keeps === 'last') await this.clip(result.text);
      if (this.state.keeps !== 'none') await api().recStop({ result: result.text, isOk: result.ok });
      this.runner = null;
      // Which flow it was, its rounds and its time stay on the Run page
      this.state = { ...this.state, isActive: false, keeps: 'none', mode: 'idle', blockId: null, endedAt: Date.now() };
      if (!isDry && isListed) this.remember(flow, result, by);
      this.notify();
      api().setRunning(false);
      if (!isDry && by === 'user') this.tellEnd(flow, result); // an AI looks by itself
    }
  }
}

export const flowControl = new FlowControl(IDLE);
