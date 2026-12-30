// Turns typed text into steps, as pressed on a US keyboard layout.
import { t } from './language.js';
const SHIFTED = {
  '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  _: '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '~': '`', '<': ',', '>': '.', '?': '/'
};
const SPECIAL = { ' ': 'SPACE', '\n': 'ENTER', '\t': 'TAB' };

function keyForChar(ch) {
  if (SPECIAL[ch]) return { key: SPECIAL[ch], shift: false };
  if (/[a-z0-9]/.test(ch)) return { key: ch.toUpperCase(), shift: false };
  if (/[A-Z]/.test(ch)) return { key: ch, shift: true };
  if (SHIFTED[ch]) return { key: SHIFTED[ch], shift: true };
  if ("-=[]\\;'`,./".includes(ch)) return { key: ch, shift: false };
  return null;
}

export function textToSteps(text, { holdMs = 40, gapMs = 40 } = {}) {
  const steps = [];
  const unsupported = new Set();
  let shiftHeld = false;
  const setShift = (on) => {
    if (on === shiftHeld) return;
    steps.push({ action: on ? 'DOWN' : 'UP', key: 'L_SHIFT', duration: 50, jitter: 0, note: on ? t('Hold Shift') : t('Release Shift') });
    shiftHeld = on;
  };

  for (const ch of String(text).replace(/\r\n?/g, '\n')) {
    const hit = keyForChar(ch);
    if (!hit) {
      unsupported.add(ch);
      continue;
    }
    if (steps.length && gapMs > 0) steps.push({ action: 'DELAY', key: '', duration: gapMs, jitter: 0, note: '' });
    setShift(hit.shift);
    steps.push({ action: 'TAP', key: hit.key, duration: holdMs, jitter: 0, note: ch.trim() ? t('Type {0}', ch) : t('Type {0}', hit.key) });
  }
  setShift(false);
  return { steps, unsupported: [...unsupported] };
}
