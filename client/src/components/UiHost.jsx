import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { onDialog, onToast } from '../services/uiBus.js';
import { t } from '../services/language.js';

const TOAST_STYLE = {
  success: { Icon: CheckCircle2, ms: 2600 },
  info: { Icon: Info, ms: 3500 },
  warning: { Icon: AlertTriangle, ms: 6000 },
  error: { Icon: XCircle, ms: 7000 }
};
const MAX_TOASTS = 3;

/** Shows the messages and questions sent through uiBus. Mounted once per window. */
export function UiHost() {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const dialogRef = useRef(null);
  const confirmRef = useRef(null);
  const timers = useRef(new Set());

  const dismiss = (id) => setToasts((prev) => prev.filter((t) => t.id !== id));

  useEffect(() => {
    const unsubToast = onToast((entry) => {
      // Repeating the same message only restarts it
      setToasts((prev) => [...prev.filter((t) => t.text !== entry.text), entry].slice(-MAX_TOASTS));
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        dismiss(entry.id);
      }, (TOAST_STYLE[entry.type] || TOAST_STYLE.info).ms);
      timers.current.add(timer);
    });
    const unsubDialog = onDialog((next) => {
      dialogRef.current?.resolve(false);
      dialogRef.current = next;
      setDialog(next);
    });
    return () => {
      unsubToast();
      unsubDialog();
      timers.current.forEach(clearTimeout);
      timers.current.clear();
    };
  }, []);

  const answer = (result) => {
    dialogRef.current?.resolve(result);
    dialogRef.current = null;
    setDialog(null);
  };

  useEffect(() => {
    if (!dialog) return undefined;
    confirmRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        answer(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [dialog]);

  return (
    <>
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map(({ id, type, text }) => {
          const { Icon } = TOAST_STYLE[type] || TOAST_STYLE.info;
          return (
            <div key={id} className={`toast ${type}`}>
              <Icon size={16} />
              <span>{text}</span>
              <button type="button" className="btn quiet icon" style={{ width: 24, height: 24 }} aria-label={t('Dismiss')} onClick={() => dismiss(id)}><X size={13} /></button>
            </div>
          );
        })}
      </div>

      {dialog && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) answer(false); }}>
          <div className="modal-box" role="alertdialog" aria-modal="true" aria-label={dialog.title}>
            <h2>{dialog.title}</h2>
            <p>{dialog.message}</p>
            <div className="modal-actions">
              <button id="btn-dialog-cancel" type="button" className="btn" onClick={() => answer(false)}>{dialog.cancelLabel}</button>
              <button id="btn-dialog-confirm" ref={confirmRef} type="button" className={`btn ${dialog.danger ? 'stop' : 'primary'}`} onClick={() => answer(true)}>{dialog.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
