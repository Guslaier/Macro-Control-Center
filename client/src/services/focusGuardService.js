// Window Focus Guard: pauses the macro when the chosen window loses focus and resumes it when
// the user comes back.
import { storage } from './storage.js';

const STORAGE_KEY_ENABLED = 'macro_control_focus_guard_enabled';
const STORAGE_KEY_TARGET = 'macro_control_focus_guard_target';
const NO_TARGET = { process: '', title: '' };

export class FocusGuardService {
  constructor() {
    this.currentFocus = { process: '', title: '' };
    this.isAutoPaused = false;
    this.listeners = new Set();
    this.loadSettings();

    // The guard can be switched in Settings or on the HUD. Both windows must follow.
    const reload = () => {
      this.loadSettings();
      this.notify();
    };
    storage.onChange(STORAGE_KEY_ENABLED, reload);
    storage.onChange(STORAGE_KEY_TARGET, reload);
  }

  loadSettings() {
    this.enabled = storage.getItem(STORAGE_KEY_ENABLED) === 'true'; // off by default
    const target = storage.getJson(STORAGE_KEY_TARGET, NO_TARGET);
    this.target = target && typeof target.process === 'string' ? target : NO_TARGET;
    if (!this.enabled) this.isAutoPaused = false;
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    storage.setItem(STORAGE_KEY_ENABLED, this.enabled ? 'true' : 'false');
    if (!this.enabled) this.isAutoPaused = false;
    this.notify();
  }

  toggleEnabled() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setTarget(process, title = '') {
    this.target = { process, title };
    storage.setJson(STORAGE_KEY_TARGET, this.target);
    this.notify();
  }

  clearTarget() {
    this.setTarget('', '');
  }

  // Start, stop, or a manual pause/resume: from here on the user is in charge, so coming back
  // to the window must not resume a macro they paused themselves
  clearAutoPause() {
    if (!this.isAutoPaused) return;
    this.isAutoPaused = false;
    this.notify();
  }

  isTarget(focus) {
    const target = (this.target.process || '').toLowerCase();
    return !!target && (focus.process || '').toLowerCase() === target;
  }

  // Returns: 'PAUSE' | 'RESUME' | null
  evaluateFocusChange(newFocus, macroState) {
    this.currentFocus = newFocus;
    let action = null;

    // Using this app or its HUD does not count as leaving the window
    if (this.enabled && !newFocus.isSelf && this.target.process) {
      const onTarget = this.isTarget(newFocus);
      if (!onTarget && macroState === 'run') {
        this.isAutoPaused = true;
        action = 'PAUSE';
      } else if (onTarget && this.isAutoPaused) {
        this.isAutoPaused = false;
        if (macroState === 'pause') action = 'RESUME';
      }
    }

    this.notify();
    return action;
  }

  async listRunningWindows() {
    try {
      const list = await window.electronAPI?.listWindows?.();
      return Array.isArray(list) ? list : [];
    } catch (e) {
      console.warn('[FocusGuard] Failed to list windows:', e);
      return [];
    }
  }

  getState() {
    return {
      enabled: this.enabled,
      target: this.target,
      currentFocus: this.currentFocus,
      isAutoPaused: this.isAutoPaused
    };
  }

  // The HUD mirrors the main window's live state
  setMirroredAutoPause(isAutoPaused) {
    if (this.isAutoPaused === !!isAutoPaused) return;
    this.isAutoPaused = !!isAutoPaused;
    this.notify();
  }

  subscribe(callback) {
    this.listeners.add(callback);
    callback(this.getState());
    return () => this.listeners.delete(callback);
  }

  notify() {
    const state = this.getState();
    this.listeners.forEach((cb) => cb(state));
  }
}

export const focusGuardService = new FocusGuardService();
