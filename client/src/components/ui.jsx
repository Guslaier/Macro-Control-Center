import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

/** The key a hotkey uses, shown inside a button */
export const Hint = ({ children }) => <kbd className="cap hint">{children}</kbd>;

export function Switch({ checked, onChange, label, ...props }) {
  return (
    <button {...props} type="button" role="switch" aria-checked={checked} aria-label={label} title={label} className="switch" onClick={() => onChange(!checked)} />
  );
}

/** A few choices side by side. options: [[value, label], ...] */
export function Segmented({ id, label, value, options, onChange }) {
  const move = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const index = options.findIndex(([v]) => v === value);
    const next = (index + step + options.length) % options.length;
    onChange(options[next][0]);
    e.currentTarget.children[next].focus();
  };
  return (
    <div id={id} className="segmented" role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} data-value={v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Button that opens a small list of actions. Children are buttons; choosing one closes it. */
/** `text` puts words on the button instead of three dots */
export function Menu({ id, label, text, children }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    rootRef.current.querySelector('.menu button:not(:disabled)')?.focus();
    const onPointer = (e) => { if (!rootRef.current.contains(e.target)) setOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('blur', onPointer);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('blur', onPointer);
    };
  }, [open]);

  const onKeyDown = (e) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      rootRef.current.querySelector('button').focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...rootRef.current.querySelectorAll('.menu button:not(:disabled)')];
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length]?.focus();
  };

  return (
    <div className="menu-anchor" ref={rootRef} onKeyDown={onKeyDown}>
      <button id={id} type="button" className={text ? 'btn' : 'btn icon'} aria-haspopup="menu" aria-expanded={open} aria-label={text ? undefined : label} title={label} onClick={() => setOpen((v) => !v)}>
        {text || <MoreHorizontal size={15} />}
      </button>
      {open && <div className="menu" onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

/** Opens a file dialog when clicked and passes on the text of the chosen file */
export function FileButton({ id, className, onText, children }) {
  const inputRef = useRef(null);
  const read = async () => {
    const input = inputRef.current;
    const file = input.files[0];
    const text = file ? await file.text().catch(() => '') : '';
    input.value = ''; // so choosing the same file again works
    if (file) onText(text);
  };
  return (
    <>
      <button id={id} type="button" className={className} onClick={() => inputRef.current.click()}>{children}</button>
      <input ref={inputRef} type="file" accept=".json,application/json" hidden onChange={read} />
    </>
  );
}
