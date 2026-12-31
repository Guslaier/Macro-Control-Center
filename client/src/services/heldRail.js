// Works out during which steps a key is being held down, so the UI can draw it.
import { resolveKey } from './keyCatalog.js';
import { needsKey } from './macroModel.js';

/**
 * Returns one entry per step: null (nothing held), 'start', 'mid' or 'end'.
 * Overlapping holds are drawn as one line, from the first press to the last release.
 */
export function heldRail(steps) {
  const held = new Set();
  return (steps || []).map((step) => {
    const before = held.size > 0;
    if (needsKey(step)) {
      const { code } = resolveKey(step.key);
      if (step.action === 'DOWN') held.add(code);
      else held.delete(code); // a tap also lets go of a held key
    }
    const after = held.size > 0;
    if (before && after) return 'mid';
    if (after) return 'start';
    if (before) return 'end';
    return null;
  });
}
