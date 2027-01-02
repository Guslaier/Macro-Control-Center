import { storage } from './storage.js';
import { t } from './language.js';

const SHORTCUTS_STORAGE_KEY = 'macro_control_global_shortcuts';

export const DEFAULT_SHORTCUTS = {
  toggleRun: 'F6',
  togglePause: 'F7',
  emergencyStop: 'F8',
  saveClip: 'F9'
};

export const SHORTCUT_LABELS = {
  toggleRun: 'Start or stop',
  togglePause: 'Pause or resume',
  emergencyStop: 'Emergency stop',
  saveClip: 'Save the last half minute'
};
const SPARE_KEYS = ['F9', 'F10', 'F11', 'Ctrl+F9']; // for a hotkey that is new and whose key the user gave to another one

// KeyboardEvent.code -> the key name Electron expects. Uses physical keys, so shortcuts can be
// set with a Thai layout active.
const CODE_TO_ACCELERATOR = {
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', Delete: 'Delete',
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Escape: 'Esc', PrintScreen: 'PrintScreen',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec'
};

export function keyNameFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return CODE_TO_ACCELERATOR[code] || null;
}

export function shortcutFromEvent(e) {
  const key = keyNameFromCode(e.code || '');
  if (!key) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

// A global shortcut takes the key away from every other program, so plain typing keys are refused
const SAFE_ALONE = /^(F\d+|PageUp|PageDown|Home|End|Insert|num.+)$/;

/** Returns why `shortcut` cannot be used for `action`, or null if it is fine */
export function shortcutProblem(action, shortcut, current) {
  const parts = shortcut.split('+');
  const hasStrongModifier = parts.includes('Ctrl') || parts.includes('Alt');
  if (!hasStrongModifier && !SAFE_ALONE.test(parts[parts.length - 1])) {
    return t('{0} is needed for typing. Add Ctrl or Alt, or use a function key.', shortcut);
  }
  const clash = Object.keys(DEFAULT_SHORTCUTS).find((name) => name !== action && current[name] === shortcut);
  return clash ? t('{0} is already used for {1}.', shortcut, t(SHORTCUT_LABELS[clash])) : null;
}

class ShortcutSettings {
  constructor() {
    this.shortcuts = this.loadShortcuts();
    this.failed = []; // actions Windows refused, usually because another program has the key
    this.listeners = new Set();
  }

  loadShortcuts() {
    const saved = storage.getJson(SHORTCUTS_STORAGE_KEY, {});
    const merged = { ...DEFAULT_SHORTCUTS };
    for (const name of Object.keys(DEFAULT_SHORTCUTS)) {
      if (saved && typeof saved[name] === 'string' && saved[name]) merged[name] = saved[name];
      else merged[name] = [merged[name], ...SPARE_KEYS].find((key) => !Object.values(saved || {}).includes(key)) || merged[name];
    }
    return merged;
  }

  getShortcuts() {
    return { ...this.shortcuts };
  }

  setShortcuts(newShortcuts) {
    this.shortcuts = { ...this.shortcuts, ...newShortcuts };
    storage.setJson(SHORTCUTS_STORAGE_KEY, this.shortcuts);
    this.notify();
    return this.applyToSystem();
  }

  async applyToSystem() {
    if (typeof window === 'undefined' || !window.electronAPI?.updateShortcuts) return [];
    try {
      const res = await window.electronAPI.updateShortcuts(this.shortcuts);
      this.failed = res?.failed || [];
    } catch (err) {
      console.error('Failed to update native shortcuts:', err);
      this.failed = Object.keys(this.shortcuts);
    }
    this.notify();
    return this.failed;
  }

  subscribe(callback) {
    this.listeners.add(callback);
    callback(this.getShortcuts(), this.failed);
    return () => this.listeners.delete(callback);
  }

  notify() {
    this.listeners.forEach((cb) => cb(this.getShortcuts(), this.failed));
  }
}

export const shortcutSettings = new ShortcutSettings();

// While the user is recording keys, F6 and friends must be recorded instead of starting a macro
export function suspendGlobalShortcuts(suspended) {
  if (typeof window !== 'undefined') window.electronAPI?.suspendShortcuts?.(suspended);
}
