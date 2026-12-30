// Turns raw key presses into macro steps.
import { MAX_DURATION_MS } from './macroModel.js';

const MIN_GAP_MS = 30;
const MIN_HOLD_MS = 25;

/**
 * events: [{ type: 'down' | 'up', key, label, t }] in the order they happened.
 *
 * A key pressed and released on its own becomes one TAP. Keys that overlap (Ctrl+C, or walking
 * with W while pressing Space) become HOLD / RELEASE steps, so combos play back as combos.
 */
export function eventsToSteps(events, { jitter = false } = {}) {
  // Drop key-ups whose key-down was never seen, and close keys still held when recording ended
  const open = new Map();
  const clean = [];
  for (const e of events) {
    if (e.type === 'down') {
      if (open.has(e.key)) continue;
      open.set(e.key, e);
      clean.push(e);
    } else if (open.has(e.key)) {
      open.delete(e.key);
      clean.push(e);
    }
  }
  const endTime = clean.length ? clean[clean.length - 1].t : 0;
  [...open.values()].reverse().forEach((e) => clean.push({ ...e, type: 'up', t: endTime }));

  const steps = [];
  const addGap = (ms) => {
    if (ms < MIN_GAP_MS) return;
    const duration = Math.min(Math.round(ms), MAX_DURATION_MS);
    steps.push({ action: 'DELAY', key: '', duration, jitter: jitter ? Math.min(Math.round(duration * 0.15), 50) : 0, note: '' });
  };

  let previousTime = null;
  for (let i = 0; i < clean.length; i++) {
    const e = clean[i];
    if (previousTime !== null) addGap(e.t - previousTime);

    const next = clean[i + 1];
    if (e.type === 'down' && next && next.type === 'up' && next.key === e.key) {
      const hold = Math.min(MAX_DURATION_MS, Math.max(MIN_HOLD_MS, Math.round(next.t - e.t)));
      steps.push({ action: 'TAP', key: e.key, duration: hold, jitter: jitter ? 10 : 0, note: '' });
      previousTime = next.t;
      i += 1;
    } else {
      const isDown = e.type === 'down';
      steps.push({ action: isDown ? 'DOWN' : 'UP', key: e.key, duration: 50, jitter: 0, note: '' });
      previousTime = e.t;
    }
  }
  return steps;
}
