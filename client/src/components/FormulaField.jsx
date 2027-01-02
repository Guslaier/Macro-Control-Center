import React, { useEffect, useRef, useState } from 'react';
import { Calculator } from 'lucide-react';
import { asComparison } from '../services/formula.js';
import { t } from '../services/language.js';

const WORDS = ['and', 'or', 'not'];
const FUNCTIONS = ['min(', 'max(', 'abs(', 'round(', 'random(', 'if('];
const LIVE_FUNCTIONS = ['speed(', 'ahead(', 'eta(', 'age(', 'seen('];

/** Text that is a formula. While it is being typed in, it offers the values and functions there are. */
export function FormulaField({ value, names, onChange, live = false, placeholder, label, field, width }) {
  const ref = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const insert = (word) => {
    const input = ref.current;
    const [a, b] = [input.selectionStart, input.selectionEnd];
    const before = value.slice(0, a);
    const text = `${before && !/[\s(]$/.test(before) ? ' ' : ''}${word}${word.endsWith('(') ? '' : ' '}`;
    onChange(before + text + value.slice(b));
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(a + text.length, a + text.length);
    });
  };
  const chip = (word, kind) => <button key={word} type="button" className={`formula-word ${kind}`} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(word)}>{word}{word.endsWith('(') ? ')' : ''}</button>;
  return (
    <span className="formula" style={{ flexBasis: width }}>
      <input ref={ref} type="text" spellCheck={false} autoComplete="off" maxLength={300} data-field={field} value={value} placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} onFocus={() => setIsOpen(true)} onBlur={() => setIsOpen(false)} />
      {isOpen && (
        <span className="formula-words">
          {names.map((n) => chip(n, 'value'))}
          {WORDS.map((w) => chip(w, 'word'))}
          {FUNCTIONS.map((w) => chip(w, 'function'))}
          {(live ? LIVE_FUNCTIONS : ['age(', 'seen(']).map((w) => chip(w, 'function'))}
        </span>
      )}
    </span>
  );
}

const OPS = [['<', 'is less than'], ['<=', 'is at most'], ['>', 'is more than'], ['>=', 'is at least'], ['=', 'is exactly'], ['!=', 'is not']];

/** "bar is less than 30". Anything more than that is typed as a formula. */
export function ConditionField({ value, names, onChange }) {
  const simple = asComparison(value);
  const [isFormula, setIsFormula] = useState(!simple && !!value.trim());
  const [number, setNumber] = useState(simple ? String(simple.number) : '50');
  useEffect(() => { if (simple) setNumber(String(simple.number)); }, [simple?.number]);

  if (isFormula || !simple) {
    return (
      <>
        <FormulaField value={value} names={names} onChange={onChange} field="formula" label={t('Condition')} placeholder={names[0] ? `${names[0]} < 30` : t('for example {0}', 'bar < 30')} />
        {simple && <button type="button" className="btn quiet icon on" onClick={() => setIsFormula(false)} title={t('Back to the simple form')} aria-label={t('Back to the simple form')}><Calculator size={13} /></button>}
      </>
    );
  }
  const set = (fields) => {
    const next = { ...simple, ...fields };
    onChange(`${next.name} ${next.op} ${next.number}`);
  };
  return (
    <>
      <select data-field="value" value={simple.name} onChange={(e) => set({ name: e.target.value })} aria-label={t('Value')} style={{ width: 104 }}>
        {[...new Set([...names, simple.name])].map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      <select data-field="op" value={simple.op} onChange={(e) => set({ op: e.target.value })} aria-label={t('How it compares')} style={{ width: 104 }}>
        {OPS.map(([op, text]) => <option key={op} value={op}>{t(text)}</option>)}
      </select>
      <input
        type="number" step="any" data-field="number" value={number} aria-label={t('Number')} style={{ width: 62 }}
        onChange={(e) => {
          setNumber(e.target.value);
          if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) set({ number: Number(e.target.value) });
        }}
        onBlur={() => setNumber(String(simple.number))}
      />
      <button type="button" className="btn quiet icon" data-action="as-formula" onClick={() => setIsFormula(true)} title={t('Type a formula instead')} aria-label={t('Type a formula instead')}><Calculator size={13} /></button>
    </>
  );
}
