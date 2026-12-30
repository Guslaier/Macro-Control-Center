import React, { useEffect, useState } from 'react';
import { Eye, Pause, Play, Square } from 'lucide-react';
import { formatClock } from '../services/macroModel.js';
import { shortcutSettings } from '../services/shortcutSettings.js';
import { Hint } from './ui';
import { t } from '../services/language.js';

export function describeFlow(state, process, inputMode) {
  if (state.mode === 'pause') return t('Paused');
  if (state.mode === 'away') return t('Waiting for you to open {0}', inputMode === 'mumu' ? 'MuMu' : process);
  return state.isDry ? t('Trying it out, nothing is clicked') : t('Running');
}

/** Start and stop for flows. Replaces the macro's bar on the Flow page and while a flow runs. */
export function FlowRunBar({ flow, state, problem, connection, onStart, onTry, onPause, onResume, onStop }) {
  const [keys, setKeys] = useState(() => shortcutSettings.getShortcuts());
  const [, tick] = useState(0);
  useEffect(() => shortcutSettings.subscribe(setKeys), []);
  useEffect(() => {
    if (!state.isActive) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [state.isActive]);

  const isPaused = state.mode === 'pause';
  const mood = state.isActive ? (state.mode === 'run' ? 'running' : 'paused') : problem ? 'offline' : 'ready';
  const idleText = problem || (connection.isReady ? t('Ready') : connection.mode === 'board' ? t('Ready to try. Connect the board to run it for real.') : t('Starting'));
  const text = state.isActive
    ? `${describeFlow(state, flow.process, connection.mode)}${state.round > 1 ? t(', round {0}', state.round) : ''}, ${formatClock(Date.now() - state.startedAt)}`
    : idleText;

  return (
    <footer className={`run-bar ${mood}`}>
      <div className="run-info">
        <strong id="run-flow-name" className="ellipsis">{state.isActive ? state.name : flow.name}</strong>
        <span id="flow-state" className="run-state num" role="status"><i className="state-dot" /> <span className="ellipsis">{text}</span></span>
      </div>
      {state.isActive ? (
        <>
          {isPaused ? (
            <button id="btn-flow-resume" type="button" className="btn run" onClick={onResume}><Play size={14} fill="currentColor" /> {t('Resume')} <Hint>{keys.togglePause}</Hint></button>
          ) : (
            <button id="btn-flow-pause" type="button" className="btn pause" onClick={onPause}><Pause size={14} fill="currentColor" /> {t('Pause')} <Hint>{keys.togglePause}</Hint></button>
          )}
          <button id="btn-flow-stop" type="button" className="btn stop" onClick={onStop}><Square size={13} fill="currentColor" /> {t('Stop')} <Hint>{keys.emergencyStop}</Hint></button>
        </>
      ) : (
        <>
          <button id="btn-flow-try" type="button" className="btn" onClick={onTry} title={t('Looks for the pictures and writes down what it would do, but presses and clicks nothing')}><Eye size={14} /> {t('Try without clicking')}</button>
          <button id="btn-flow-start" type="button" className="btn run" onClick={onStart}><Play size={14} fill="currentColor" /> {t('Start')} <Hint>{keys.toggleRun}</Hint></button>
        </>
      )}
    </footer>
  );
}
