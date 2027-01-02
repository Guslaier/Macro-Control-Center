// Finds out whether a program reacts to the second mouse and keyboard: does something, and looks
// whether the window changed more than it does by itself.
import { serialManager } from './serialManager.js';

const WATCH_MS = 700;
const PRESS_MS = 60;
const KEY_A = 97;
const EXTRA_PIXELS = 12; // a blinking text cursor alone changes about this many

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(name, query) {
  const answer = await window.electronAPI.flow[name]({ ...query, mode: serialManager.mode });
  if (!answer.ok) throw new Error(answer.error);
  return answer.result;
}
const must = (result) => { if (!result.ok) throw new Error(result.error); };

/** kind: 'click' (the user chooses the spot) or 'key'. Resolves to true, false, or null when cancelled. */
export async function tryWindow(process, kind) {
  const point = kind === 'click' ? await ask('pickPoint', { process }) : null;
  if (kind === 'click' && !point) return null;
  const at = await ask('front', { process });
  const changed = async () => {
    await ask('compare', { process, remember: true });
    return async () => (await ask('compare', { process })).changed;
  };

  await serialManager.aim(process);
  must(await serialManager.startLive());
  try {
    if (point) {
      must(await serialManager.live('MOVETO', Math.round(at.x + point.x * (at.w - 1)), Math.round(at.y + point.y * (at.h - 1))));
      await sleep(300); // a button may light up under the mouse, that does not count
    }
    let look = await changed();
    await sleep(WATCH_MS);
    const byItself = await look();

    look = await changed();
    const [down, up, value] = point ? ['MDOWN', 'MUP', 1] : ['KDOWN', 'KUP', KEY_A];
    must(await serialManager.live(down, value));
    await sleep(PRESS_MS);
    must(await serialManager.live(up, value));
    await sleep(WATCH_MS - PRESS_MS);
    return (await look()) > byItself * 1.5 + EXTRA_PIXELS;
  } finally {
    await serialManager.stopAndWait();
    await serialManager.aim(serialManager.windowTarget);
  }
}
