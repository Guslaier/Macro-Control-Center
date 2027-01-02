import React, { useEffect, useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { formatClock } from '../services/macroModel.js';
import { shortcutSettings } from '../services/shortcutSettings.js';
import { modeInfo } from '../services/inputMode.js';
import { Hint } from './ui';
import { t } from '../services/language.js';

export function describeFlow(state, process, inputMode) {
  if (state.mode === 'pause') return t('Paused');
  if (state.mode === 'away') return t('Waiting for you to open {0}', inputMode === 'mumu' ? 'MuMu' : process);
  return state.isDry ? t('Trying it out, nothing is clicked') : t('Running');
}

/** Draws again twice a second while something runs, for the time on the screen */
export function useClock(isActive) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!isActive) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [isActive]);
}

/** Who presses the keys, next to Start */
export const RunMode = ({ mode }) => <span className="run-mode" data-mode={mode} title={t(modeInfo(mode).help)}>{t(modeInfo(mode).short)}</span>;

/** Start and stop for flows. Replaces the macro's bar while a flow is chosen or runs. */
export function FlowRunBar({ flow, state, problem, connection, onStart, onPause, onResume, onStop }) {
  const [keys, setKeys] = useState(() => shortcutSettings.getShortcuts());
  useEffect(() => shortcutSettings.subscribe(setKeys), []);
  useClock(state.isActive);

  const isPaused = state.mode === 'pause';
  const mood = state.isActive ? (state.mode === 'run' ? 'running' : 'paused') : problem || !connection.isReady ? 'offline' : 'ready';
  const idleText = problem || (connection.isReady ? t('Ready') : connection.mode === 'board' && !connection.isConnected ? t('The board is not connected') : t('Starting'));
  const text = state.isActive
    ? `${describeFlow(state, state.process, state.inputMode)}${state.round > 1 ? t(', round {0}', state.round) : ''}, ${formatClock(Date.now() - state.startedAt)}`
    : idleText;

  return (
    <footer className={`run-bar ${mood}`}>
      <div className="run-info">
        <div className="run-name"><span className="run-kind">{t('Flow')}</span><strong id="run-flow-name" className="ellipsis">{state.isActive ? state.name : flow.name}</strong></div>
        <span id="flow-state" className="run-state num" role="status"><i className="state-dot" /> <span className="ellipsis">{text}</span></span>
      </div>
      <RunMode mode={state.isActive ? state.inputMode : connection.mode} />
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
        <button id="btn-flow-start" type="button" className="btn run" onClick={onStart}><Play size={14} fill="currentColor" /> {t('Start')} <Hint>{keys.toggleRun}</Hint></button>
      )}
    </footer>
  );
}
