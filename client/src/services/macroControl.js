// The macro with mouse steps that runs right now. Macros with keys only run on the board itself.
import { LiveControl, ask, handsFor } from './liveControl.js';
import { MacroRunner } from './macroRunner.js';
import { serialManager } from './serialManager.js';
import { isHiddenMode } from './inputMode.js';
import { t } from './language.js';

const SHOW_EVERY_MS = 100; // steps can be much faster than anyone can read

const screenEyes = { place: () => ask('place'), cursor: () => ask('cursor') };
// The second mouse is never in the way. VirtualBoard.exe itself refuses windows it must not play in.
const hiddenEyes = (mouse) => ({ place: async () => ({}), cursor: async () => (mouse.x === undefined ? null : { ...mouse }) });

const IDLE = { isActive: false, mode: 'idle', step: 0, round: 0 };

class MacroControl extends LiveControl {
  /** Resolves when the macro has ended: { ok, text } */
  async start(macro) {
    if (this.runner) return { ok: false, text: t('Stop the running macro first.') };
    if (!window.electronAPI?.flow) return { ok: false, text: t('Mouse steps only work in the desktop app.') };
    const { mode, windowTarget } = serialManager;
    const mouse = {};
    this.runner = new MacroRunner({
      eyes: isHiddenMode(mode) ? hiddenEyes(mouse) : screenEyes,
      hands: handsFor(mode, windowTarget, mouse),
      onChange: (change) => this.show(change)
    });
    this.state = { isActive: true, mode: 'run', step: 1, round: 1 };
    this.notify();
    try {
      return await this.runner.run(macro);
    } finally {
      this.runner = null;
      this.state = { ...IDLE, round: this.state.round }; // how many loops it did stays on the Run page
      clearTimeout(this.timer);
      this.timer = null;
      this.notify();
    }
  }

  /** Another macro starts, so the last one is not shown any more */
  forget() {
    if (this.runner || !this.state.round) return;
    this.state = IDLE;
    this.notify();
  }

  show({ mode, step = 1, round }) {
    const isNews = mode !== this.state.mode;
    this.state = { isActive: true, mode, step, round: Math.max(1, round) };
    if (isNews) this.notify();
    else this.timer ||= setTimeout(() => {
      this.timer = null;
      this.notify();
    }, SHOW_EVERY_MS);
  }
}

export const macroControl = new MacroControl(IDLE);
