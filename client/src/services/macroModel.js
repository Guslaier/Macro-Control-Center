// Rules for what a macro is: cleaning up loaded data, checking it, and turning it into the
// packet the ESP32 understands. No UI and no hardware access in here.
import { keyName, mouseButtonOf, resolveKey } from './keyCatalog.js';
import { t } from './language.js';

export const MAX_STEPS = 128;
export const MIN_DURATION_MS = 5;
export const MAX_DURATION_MS = 60000; // the firmware stores 16-bit milliseconds
export const MAX_JITTER_MS = 1000;
export const MAX_LOOPS = 99999;
export const MAX_REST_INTERVAL = 1000;
export const MAX_NOTCHES = 50;
export const ACTIONS = ['TAP', 'DOWN', 'UP', 'DELAY', 'SCROLL', 'MOVE'];
const KEY_ACTIONS = ['TAP', 'DOWN', 'UP'];
export const LOOP_MODES = ['infinite', 'count', 'once'];

// Limits of the original firmware. A newer board reports its own through CMD:INFO.
export const DEFAULT_LIMITS = { fw: null, rx: 2048, maxSteps: MAX_STEPS, live: false };

// The firmware pauses about this long between two steps
const STEP_OVERHEAD_MS = 5;
// Roughly, for steps that the app plays itself
const MOVE_MS = 200;
const NOTCH_MS = 25;

let idCounter = 0;
export function newId(prefix) {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Taps, holds and releases need a key or a mouse button */
export const needsKey = (step) => KEY_ACTIONS.includes(step.action);
export const isMouseStep = (step) => step.action === 'SCROLL' || step.action === 'MOVE' || (needsKey(step) && !!mouseButtonOf(resolveKey(step.key).code));
/** The board can only store keys, so the app plays these macros itself, one step at a time */
export const usesMouse = (profile) => profile.steps.some(isMouseStep);

const toPixel = (value) => clampInt(value, -32768, 32767, null);

export function normalizeStep(raw) {
  const step = raw && typeof raw === 'object' ? raw : {};
  const action = ACTIONS.includes(step.action) ? step.action : 'TAP';
  return {
    id: typeof step.id === 'string' && step.id ? step.id : newId('step'),
    action,
    key: step.key === null || step.key === undefined ? '' : (typeof step.key === 'number' ? step.key : String(step.key)),
    duration: clampInt(step.duration, MIN_DURATION_MS, MAX_DURATION_MS, 50),
    jitter: clampInt(step.jitter, 0, MAX_JITTER_MS, 0),
    note: typeof step.note === 'string' ? step.note.slice(0, 200) : '',
    ...(action === 'SCROLL' && { amount: clampInt(step.amount, -MAX_NOTCHES, MAX_NOTCHES, 0) || -3 }), // above 0 is up
    ...(action === 'MOVE' && { x: toPixel(step.x), y: toPixel(step.y) }) // a place on the screen, null until it is chosen
  };
}

export function normalizeProfile(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  const steps = (Array.isArray(p.steps) ? p.steps : []).map((s) => {
    const step = normalizeStep(s);
    if (seen.has(step.id)) step.id = newId('step'); // older versions could create twins
    seen.add(step.id);
    return step;
  });
  return {
    id: typeof p.id === 'string' && p.id ? p.id : newId('prof'),
    name: (typeof p.name === 'string' && p.name.trim() ? p.name : 'Unnamed Macro').slice(0, 60),
    loopMode: LOOP_MODES.includes(p.loopMode) ? p.loopMode : 'infinite',
    targetLoops: clampInt(p.targetLoops, 1, MAX_LOOPS, 10),
    microPauseInterval: clampInt(p.microPauseInterval, 0, MAX_REST_INTERVAL, 0),
    steps
  };
}

// The board keeps 31 bytes of the name. Cut between characters, not inside one.
function shortName(name) {
  const encoder = new TextEncoder();
  let out = '';
  let bytes = 0;
  for (const ch of name || '') {
    bytes += encoder.encode(ch).length;
    if (bytes > 31) break;
    out += ch;
  }
  return out;
}

// Values equal to the firmware's defaults (TAP, 50ms, no jitter, no key) are left out.
// That makes the packet about half the size, and the original firmware reads it too.
export function buildSyncPacket(profile) {
  const payload = {
    p: shortName(profile.name),
    m: profile.loopMode === 'infinite' ? 'inf' : profile.loopMode,
    tl: profile.targetLoops || 1,
    mp: profile.microPauseInterval || 0,
    s: profile.steps.map((step) => {
      const out = {};
      if (step.action !== 'TAP') out.a = step.action;
      if (step.action !== 'DELAY') out.k = resolveKey(step.key).code;
      if (step.action === 'TAP' || step.action === 'DELAY') {
        if (step.duration !== 50) out.d = step.duration;
        if (step.jitter) out.j = step.jitter;
      }
      return out;
    })
  };
  const packet = `SYNC:${JSON.stringify(payload)}\n`;
  return { packet, bytes: new TextEncoder().encode(packet).length };
}

// `errors` stop the macro from being sent. `warnings` only tell the user about it.
export function analyzeProfile(profile, limits = DEFAULT_LIMITS, mode = 'board') {
  const errors = [];
  const warnings = [];
  const steps = profile?.steps || [];
  const isLive = steps.some(isMouseStep);
  const bytes = isLive ? 0 : buildSyncPacket(profile || { steps: [] }).bytes;

  if (steps.length === 0) errors.push(t('This macro has no steps yet.'));
  if (isLive && limits.fw && !limits.live) errors.push(t('The board needs firmware 2.2.0 or newer for mouse steps.'));
  if (!isLive && steps.length > limits.maxSteps) {
    errors.push(t('{0} steps is more than the board can hold ({1}).', steps.length, limits.maxSteps));
  }
  // The board needs one byte of its buffer for the end marker, and drops the line ending
  if (bytes - 1 > limits.rx - 1) {
    errors.push(t('This macro is {0} bytes and the board accepts {1}.{2}', bytes, limits.rx, limits.fw ? '' : t(' Updating the ESP32 firmware raises this limit.')));
  }

  const held = new Map();
  steps.forEach((step, i) => {
    if (step.action === 'MOVE') {
      if (mode === 'mumu') errors.push(t('Step {0}: a spot on the screen does not exist in MuMu. Use a flow to tap somewhere there.', i + 1));
      else if (step.x === null || step.y === null) errors.push(t('Step {0}: choose the spot to go to.', i + 1));
    }
    if (!needsKey(step)) return;
    const key = resolveKey(step.key);
    if (!key.code) {
      errors.push(t('Step {0} has no usable key.', i + 1));
      return;
    }
    if (mode === 'mumu' && mouseButtonOf(key.code) > 1) errors.push(t('Step {0}: Android only knows taps. Choose the left mouse button for MuMu.', i + 1));
    if (step.action === 'DOWN') {
      if (held.has(key.code)) warnings.push(t('Step {0} holds {1} again while it is already held.', i + 1, keyName(key)));
      held.set(key.code, i);
    } else if (step.action === 'UP') {
      if (!held.has(key.code)) warnings.push(t('Step {0} releases {1}, but nothing before it holds that key.', i + 1, keyName(key)));
      held.delete(key.code);
    } else if (held.has(key.code)) {
      warnings.push(t('Step {0} taps {1} while it is held, which also lets it go.', i + 1, keyName(key)));
      held.delete(key.code);
    }
  });
  held.forEach((index, code) => {
    warnings.push(t('{0} is held at step {1} and never released.', keyName(resolveKey(code)), index + 1));
  });

  return { errors, warnings, bytes, ok: errors.length === 0 };
}

export function estimateLoopMs(profile) {
  return (profile?.steps || []).reduce((sum, step) => {
    const ms = { TAP: step.duration, DELAY: step.duration, MOVE: MOVE_MS, SCROLL: Math.abs(step.amount) * NOTCH_MS }[step.action] || 0;
    return sum + STEP_OVERHEAD_MS + ms;
  }, 0);
}

/** A running clock: always in seconds, so it does not jump from "980ms" to "1.0s" */
export const formatClock = (ms) => (ms < 1000 ? `${(ms / 1000).toFixed(1)}s` : formatDuration(ms));

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '--';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
