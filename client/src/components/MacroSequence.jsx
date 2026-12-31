import React, { useEffect, useMemo, useRef } from 'react';
import { keyName, resolveKey } from '../services/keyCatalog.js';
import { heldRail } from '../services/heldRail.js';
import { formatDuration } from '../services/macroModel.js';
import { t } from '../services/language.js';

const CAP_STYLE = { TAP: 'cap', DOWN: 'cap hold', UP: 'cap release' };
const VERB = { DOWN: 'hold', UP: 'release' };

export function KeyCap({ step, children }) {
  const key = resolveKey(step.key);
  return <kbd className={key.code ? CAP_STYLE[step.action] : 'cap bad'}>{children || (key.code ? keyName(key) : t('No key'))}</kbd>;
}

function StepText({ step }) {
  if (step.action === 'DELAY') return <span className="num">{formatDuration(step.duration)}</span>;
  if (step.action === 'SCROLL') return <span className="num">{step.amount > 0 ? t('Scroll up {0}', step.amount) : t('Scroll down {0}', -step.amount)}</span>;
  if (step.action === 'MOVE') return <span className="num">{step.x === null || step.y === null ? t('go to ?') : t('go to {0}, {1}', step.x, step.y)}</span>;
  return <>{VERB[step.action] && t(VERB[step.action])} <KeyCap step={step} /></>;
}

/** The whole macro as a row of keycaps. `current` is the 1-based step that is running now. */
export function MacroSequence({ steps, current = 0, followEnd = false }) {
  const boxRef = useRef(null);
  const rail = useMemo(() => heldRail(steps), [steps]);

  // Only scrolls inside this box, never the page
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (followEnd) box.scrollTop = box.scrollHeight;
    const cell = current ? box.children[current - 1] : null;
    if (!cell) return;
    const top = cell.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + cell.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - 4;
  }, [current, followEnd, steps.length]);

  return (
    <div className="sequence" ref={boxRef}>
      {steps.map((step, i) => {
        const className = ['seq-step', step.action === 'DELAY' && 'seq-wait', current === i + 1 && 'current'].filter(Boolean).join(' ');
        return (
          <span key={step.id || i} className={className} data-rail={rail[i] || undefined} title={step.note || undefined}>
            <StepText step={step} />
          </span>
        );
      })}
    </div>
  );
}
