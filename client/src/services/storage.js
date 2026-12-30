// One place for everything the app remembers.
// In the desktop app it is a file shared by both windows (and by dev and normal runs).
// In a plain browser it falls back to localStorage.
const bridge = typeof window !== 'undefined' && window.electronAPI?.loadStore ? window.electronAPI : null;
const hasLocalStorage = () => {
  try {
    return typeof localStorage !== 'undefined';
  } catch (e) {
    return false;
  }
};

class Storage {
  constructor() {
    this.listeners = new Map();
    this.errorListeners = new Set();
    this.cache = {};
    this.recovered = false;

    if (bridge) {
      const loaded = bridge.loadStore() || {};
      this.cache = loaded.data || {};
      this.recovered = !!loaded.recovered;
      this.importFromLocalStorage();
      bridge.onStoreChanged(({ key, value }) => {
        this.cache[key] = value;
        this.emit(key, value);
      });
    }
  }

  // Older versions kept everything in localStorage
  importFromLocalStorage() {
    if (!hasLocalStorage()) return;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith('macro_control') && this.getItem(key) === null) {
        this.setItem(key, localStorage.getItem(key));
      }
    }
  }

  getItem(key) {
    if (bridge) return this.cache[key] ?? null;
    return hasLocalStorage() ? localStorage.getItem(key) : (this.cache[key] ?? null);
  }

  setItem(key, value) {
    const text = String(value);
    if (bridge) {
      this.cache[key] = text;
      bridge.setStoreItem(key, text)
        .then((res) => { if (!res?.success) this.reportError(res?.error); })
        .catch((err) => this.reportError(err.message));
      return;
    }
    try {
      if (hasLocalStorage()) localStorage.setItem(key, text);
      else this.cache[key] = text;
    } catch (err) {
      this.reportError(err.message);
    }
  }

  getJson(key, fallback) {
    try {
      const text = this.getItem(key);
      return text === null ? fallback : JSON.parse(text);
    } catch (e) {
      return fallback;
    }
  }

  setJson(key, value) {
    this.setItem(key, JSON.stringify(value));
  }

  // Called when the other window changes `key`
  onChange(key, callback) {
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(callback);
    return () => this.listeners.get(key).delete(callback);
  }

  emit(key, value) {
    this.listeners.get(key)?.forEach((cb) => cb(value));
  }

  onError(callback) {
    this.errorListeners.add(callback);
    return () => this.errorListeners.delete(callback);
  }

  reportError(message) {
    console.error('[Storage] Save failed:', message);
    this.errorListeners.forEach((cb) => cb(message || 'Unknown error'));
  }
}

export const storage = new Storage();
