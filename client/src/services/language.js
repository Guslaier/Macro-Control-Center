// English and Thai. The texts in the code are English, locales/th.json has the Thai ones.
// Write t('...') around every text a person can see, with {0}, {1} for the parts that change.
// A text in a constant outside of a function gets its t() where it is shown, not where it is defined.
import { useSyncExternalStore } from 'react';
import th from '../../locales/th.json' with { type: 'json' };
import { storage } from './storage.js';

const LANGUAGE_KEY = 'macro_control_language'; // main.cjs reads it too
export const LANGUAGES = [['th', 'ไทย'], ['en', 'English']];

const listeners = new Set();
const read = () => (storage.getItem(LANGUAGE_KEY) === 'th' ? 'th' : 'en');
let current = read();

export const getLanguage = () => current;

export function t(text, ...values) {
  const words = current === 'th' ? th[text] ?? text : text;
  return values.length ? words.replace(/\{(\d)\}/g, (_, i) => String(values[i])) : words;
}

const show = (language) => {
  if (language === current) return;
  current = language;
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  listeners.forEach((cb) => cb());
};

export function setLanguage(language) {
  storage.setItem(LANGUAGE_KEY, language);
  show(read());
}
storage.onChange(LANGUAGE_KEY, () => show(read())); // changed in the other window
if (typeof document !== 'undefined') document.documentElement.lang = current;

const subscribe = (callback) => {
  listeners.add(callback);
  return () => listeners.delete(callback);
};
/** Draws the component again when the language changes */
export const useLanguage = () => useSyncExternalStore(subscribe, getLanguage);
