// Tells the user something while they look at another window: a sound, and the text in the floating panel.
// Windows only shows notifications of installed programs, and hides them during games.
import { storage } from './storage.js';

const AGAIN_MS = 3000;  // the same text is not repeated faster than this, for blocks in a quick loop
const SOUND_MS = 700;

const setting = (key) => ({ // on, unless it was turned off
  get: () => storage.getItem(key) !== 'false',
  set: (isOn) => storage.setItem(key, isOn ? 'true' : 'false')
});
export const alertAtEnd = setting('macro_control_alert_end');
export const alertSound = setting('macro_control_alert_sound');

const TONES = { info: [784, 1047, 1319], error: [523, 392, 392] }; // up for news, down for trouble
let audio = null;
let last = { text: '', at: -Infinity };
let soundAt = -Infinity;

function play(kind) {
  const Audio = globalThis.AudioContext;
  if (!Audio) return;
  audio ||= new Audio();
  audio.resume?.().catch(() => {});
  (TONES[kind] || TONES.info).forEach((pitch, i) => {
    const from = audio.currentTime + 0.02 + i * 0.16;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0, from);
    volume.gain.linearRampToValueAtTime(0.35, from + 0.015); // without a click at both ends
    volume.gain.exponentialRampToValueAtTime(0.001, from + 0.3);
    tone.connect(volume).connect(audio.destination);
    tone.start(from);
    tone.stop(from + 0.32);
  });
}

/** kind: "info" or "error". False when the same was said just now. */
export function showAlert({ title, text, kind = 'info', hasSound = true }, now = Date.now()) {
  const isSame = last.text === `${title}\n${text}`;
  if (isSame && now - last.at < AGAIN_MS) return false;
  last = { text: `${title}\n${text}`, at: now };
  globalThis.window?.electronAPI?.showAlert?.({ title, text, kind });
  if (hasSound && alertSound.get() && now - soundAt >= SOUND_MS) {
    soundAt = now;
    try { play(kind); } catch (err) { console.warn('[Alert] No sound:', err.message); }
  }
  return true;
}
