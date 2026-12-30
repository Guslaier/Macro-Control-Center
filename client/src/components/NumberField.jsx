import React, { useEffect, useState } from 'react';
import { clampInt } from '../services/macroModel.js';

/**
 * Number input that lets you clear it and type freely. The value is checked and saved when you
 * leave the field or press Enter, instead of jumping while you type.
 */
export function NumberField({ value, min, max, onCommit, ...props }) {
  const [text, setText] = useState(String(value));

  useEffect(() => setText(String(value)), [value]);

  const commit = () => {
    const next = clampInt(text, min, max, value);
    setText(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      {...props}
      type="number"
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        // Arrow buttons and the mouse wheel do not blur the field, so take valid values right away
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isInteger(n) && n >= min && n <= max && n !== value) onCommit(n);
      }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}
