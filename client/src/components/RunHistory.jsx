import React, { useEffect, useState } from 'react';
import { Bot, Images } from 'lucide-react';
import { showValue } from '../services/formula.js';
import { formatClock } from '../services/macroModel.js';
import { runHistory, sumUp } from '../services/runHistory.js';
import { askConfirm } from '../services/uiBus.js';
import { t } from '../services/language.js';

const SHOWN = 8;
const when = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const Counts = ({ counts }) => Object.entries(counts || {}).map(([name, n]) => <span key={name} className="run-count"><b className="num">{showValue(n)}</b> {name}</span>);

/** The runs of this flow, and what each one came to */
export function RunHistory({ flow, isRunning }) {
  const [runs, setRuns] = useState(() => runHistory.of(flow.id));
  const [isAll, setIsAll] = useState(false);
  useEffect(() => {
    setRuns(runHistory.of(flow.id));
    return runHistory.onChange(() => setRuns(runHistory.of(flow.id)));
  }, [flow.id, isRunning]);
  if (runs.length === 0) return null;
  const sum = sumUp(runs);
  const clear = async () => {
    if (!(await askConfirm({ title: t('Clear the list of runs'), message: t('Forget what the {0} runs of "{1}" came to? Recordings are not deleted.', runs.length, flow.name), confirmLabel: t('Clear'), danger: true }))) return;
    runHistory.clear(flow.id);
    setRuns([]);
  };
  return (
    <section className="panel run-history" id="run-history">
      <div className="panel-head">
        <h2>{t('Past runs')}</h2>
        <span className="small muted">{runs.length > 1 && <>{t('{0} runs, {1} together', sum.runs, formatClock(sum.ms))} <Counts counts={sum.counts} /></>}</span>
        <span className="spacer" />
        <button id="btn-clear-history" type="button" className="btn quiet" onClick={clear}>{t('Clear')}</button>
      </div>
      <div className="run-rows">
        {(isAll ? runs : runs.slice(0, SHOWN)).map((r) => (
          <div key={r.startedAt} className="run-row" data-run={r.isOk ? 'ok' : 'bad'}>
            <span className="num muted">{when(r.startedAt)}</span>
            <span className="num">{formatClock(r.endedAt - r.startedAt)}</span>
            <span className="run-counts"><Counts counts={r.counts} /></span>
            <span className={`ellipsis small ${r.isOk ? 'muted' : 'bad'}`} title={r.text}>{r.by === 'ai' && <Bot size={12} aria-label={t('Started by the AI')} />} {r.text}</span>
            {r.clips > 0 && <span className="small muted" title={t('Saved pictures of this run')}><Images size={12} /> {r.clips}</span>}
          </div>
        ))}
      </div>
      {runs.length > SHOWN && <button type="button" className="btn quiet" onClick={() => setIsAll((v) => !v)}>{isAll ? t('Show fewer') : t('Show all {0}', runs.length)}</button>}
    </section>
  );
}
