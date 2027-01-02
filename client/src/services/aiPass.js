// "Allow for 1 hour": the user lets an AI run things without being asked every time.
// It is good for one window and one way of pressing, lives only in memory, and ends with the
// stop key, with a no, when the AI is turned off, or when another window is chosen.

export const PASS_MS = 60 * 60000;
export const AWAY_MS = 30000;
const SHAKE_PX = 4;

/**
 * Is the real mouse still where the AI left it, just now? Then the user keeps their hands off, and the
 * next step needs no countdown. `left` is { at, x, y } from the end of the last run, `cursor` is { x, y }.
 */
export const isLeftAlone = (left, cursor, now = Date.now()) => !!left && !!cursor && now - left.at < AWAY_MS &&
  Math.abs(cursor.x - left.x) <= SHAKE_PX && Math.abs(cursor.y - left.y) <= SHAKE_PX;

export function createPass(now = Date.now) {
  let pass = null; // { process, isMuMu, mode, until }
  const current = () => {
    if (pass && now() >= pass.until) pass = null;
    return pass;
  };
  return {
    give({ process, isMuMu, mode }) {
      pass = { process, isMuMu: !!isMuMu, mode, until: now() + PASS_MS };
      return pass;
    },
    current,
    /**
     * What presses the keys without asking again, or null when the user has to be asked. `wanted` is the
     * way of pressing that the AI asks for. Another one than the user allowed is a new question.
     */
    modeFor({ process, isMuMu, wanted }) {
      if (!current()) return null;
      if (pass.process !== process || pass.isMuMu !== !!isMuMu) pass = null;
      return pass && (!wanted || wanted === pass.mode) ? pass.mode : null;
    },
    minutesLeft: () => (current() ? Math.ceil((pass.until - now()) / 60000) : 0),
    end() { pass = null; }
  };
}
