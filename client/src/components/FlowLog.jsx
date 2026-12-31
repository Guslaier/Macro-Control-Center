import React, { useEffect, useRef } from 'react';
import { flowControl } from '../services/flowControl.js';
import { t } from '../services/language.js';

/** What a flow did the last time it ran */
export function FlowLog({ lines, isActive }) {
  const boxRef = useRef(null);
  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [lines]);
  if (lines.length === 0) return null;
  return (
    <section className="panel flow-log">
      <div className="panel-head">
        <h2>{t('What it did')}</h2>
        {!isActive && <button type="button" className="btn quiet" onClick={() => flowControl.clearLog()}>{t('Clear')}</button>}
      </div>
      <div ref={boxRef} id="flow-log" className="log-lines">
        {lines.map((l) => <div key={l.id} className={`flow-line ${l.type}`}><span className="time">{l.time}</span><span>{l.text}</span></div>)}
      </div>
    </section>
  );
}
