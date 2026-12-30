// In-app messages and questions.
// window.alert/confirm freeze the page, which stops the heartbeat to the ESP32. After two
// seconds the board then stops the macro on its own, so the app must never use them.
import { t } from './language.js';
const toastListeners = new Set();
const dialogListeners = new Set();
let nextId = 1;

export function toast(type, text) {
  const entry = { id: nextId++, type, text };
  toastListeners.forEach((cb) => cb(entry));
}

/** Resolves to true (confirmed) or false (cancelled, Esc, or replaced by another question) */
export function askConfirm({ title, message, confirmLabel = t('OK'), cancelLabel = t('Cancel'), danger = false }) {
  return new Promise((resolve) => {
    if (dialogListeners.size === 0) return resolve(false);
    dialogListeners.forEach((cb) => cb({ id: nextId++, title, message, confirmLabel, cancelLabel, danger, resolve }));
  });
}

export function onToast(callback) {
  toastListeners.add(callback);
  return () => toastListeners.delete(callback);
}

export function onDialog(callback) {
  dialogListeners.add(callback);
  return () => dialogListeners.delete(callback);
}
