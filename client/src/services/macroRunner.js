// Plays a macro with mouse steps, one step at a time. The board can only store keys, and it does not
// know where the mouse is. Everything else is as for a macro on the board: loops, rests, held keys.
//
// A macro has no window of its own. So it waits while this app is in front or under the mouse, because
// it would click on its own buttons, and it ends in front of a competitive online game.
import { FlowEnd, FlowRunner } from './flowRunner.js';
import { mouseButtonOf } from './keyCatalog.js';
import { t } from './language.js';

const REST_MS = 1000; // to three times as long, like the board

export class MacroRunner extends FlowRunner {
  /** Resolves to { ok, text } and never throws. How long it may run is up to the user (auto-stop). */
  run(macro) { return super.run({ ...macro, maxMinutes: Infinity }); }

  async isInPlace() {
    const place = await this.see(() => this.eyes.place());
    if (!place) return false;
    if (place.isBlocked) throw new FlowEnd(t('This does not work in competitive online games.'));
    const usesMouseNow = this.isClicking || [...this.keys].some(mouseButtonOf);
    return !place.isOwn && !(usesMouseNow && place.isUnderOwn);
  }

  async beforeClick() {
    this.isClicking = true;
    try {
      await this.gate();
    } finally {
      this.isClicking = false;
    }
  }

  async runRound(round) {
    const { steps, microPauseInterval: every } = this.flow;
    if (every > 0 && round > 1 && (round - 1) % every === 0) await this.rest(REST_MS + this.random() * 2 * REST_MS);
    for (const [i, step] of steps.entries()) {
      await this.gate();
      this.set({ step: i + 1 });
      await this.playStep(step);
    }
    this.set({ round: round + 1 }); // for the number of loops that are done
  }
}
