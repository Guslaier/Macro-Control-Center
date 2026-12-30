// How large the app is shown. The Electron side watches this setting and zooms both windows.
import { useEffect, useState } from 'react';
import { storage } from './storage.js';

const UI_SCALE_KEY = 'macro_control_ui_scale';
export const UI_SCALES = [1, 1.1, 1.2, 1.3, 1.4, 1.5];
export const DEFAULT_UI_SCALE = 1.2;

export function getUiScale() {
  const saved = Number(storage.getItem(UI_SCALE_KEY));
  return UI_SCALES.includes(saved) ? saved : DEFAULT_UI_SCALE;
}

const listeners = new Set();
export function setUiScale(scale) {
  if (!UI_SCALES.includes(scale) || scale === getUiScale()) return;
  storage.setItem(UI_SCALE_KEY, scale);
  listeners.forEach((cb) => cb(scale));
}

/** direction: 1 = larger, -1 = smaller, 0 = back to normal */
export function stepUiScale(direction) {
  if (direction === 0) return setUiScale(DEFAULT_UI_SCALE);
  return setUiScale(UI_SCALES[UI_SCALES.indexOf(getUiScale()) + direction]);
}

export function useUiScale() {
  const [scale, setScale] = useState(getUiScale);
  useEffect(() => {
    listeners.add(setScale);
    return () => listeners.delete(setScale);
  }, []);
  return scale;
}
