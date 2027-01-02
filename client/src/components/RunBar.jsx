import React, { useEffect, useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { formatClock } from '../services/macroModel.js';
import { shortcutSettings } from '../services/shortcutSettings.js';
import { Hint } from './ui';
import { RunMode } from './FlowRunBar';
import { t } from '../services/language.js';

function describe({ telemetry, connection, session, isGuardPaused, stepCount }) {
  const progress = t('step {0} of {1}, loop {2}, {3}', telemetry.step, stepCount, telemetry.loop + 1, formatClock(session.elapsedMs));
  if (telemetry.isAway) return ['paused', t('Waiting: this app is in front or under the mouse')];
  if (telemetry.state === 'run') return ['running', t('Running: {0}', progress)];
  if (telemetry.state === 'pause') return ['paused', isGuardPaused ? t('Paused because you left the window') : t('Paused: {0}', progress)];
  if (connection.isReady) return ['ready', stepCount ? t('Ready') : t('No steps yet')];
  if (connection.mode !== 'board') return ['offline', t('Starting')];
  return ['offline', connection.isConnected ? t('The board is starting') : t('The board is not connected')];
}

/** Start, pause and stop. On screen on every page. */
export function RunBar({ profile, telemetry, connection, session, isGuardPaused, onStart, onPause, onResume, onStop }) {
  const [keys, setKeys] = useState(() => shortcutSettings.getShortcuts());
  useEffect(() => shortcutSettings.subscribe(setKeys), []);

  const stepCount = profile.steps.length;
  const [mood, text] = describe({ telemetry, connection, session, isGuardPaused, stepCount });
  const isRunning = telemetry.state === 'run';
  const isPaused = telemetry.state === 'pause';
  const percent = (isRunning || isPaused) && stepCount ? Math.min(100, (telemetry.step / stepCount) * 100) : 0;

  return (
    <footer className={`run-bar ${mood}`}>
      <div className="run-progress"><i style={{ width: `${percent}%` }} /></div>
      <div className="run-info">
        <div className="run-name"><span className="run-kind">{t('Macro')}</span><strong id="run-macro-name" className="ellipsis">{profile.name}</strong></div>
        <span id="run-state" className="run-state num" role="status"><i className="state-dot" /> <span className="ellipsis">{text}</span></span>
      </div>
      <RunMode mode={connection.mode} />
      {!isRunning && !isPaused && (
        <button id="btn-global-start" type="button" className="btn run" onClick={onStart}>
          <Play size={14} fill="currentColor" /> {t('Start')} <Hint>{keys.toggleRun}</Hint>
        </button>
      )}
      {isRunning && (
        <button id="btn-global-pause" type="button" className="btn pause" onClick={onPause}>
          <Pause size={14} fill="currentColor" /> {t('Pause')} <Hint>{keys.togglePause}</Hint>
        </button>
      )}
      {isPaused && (
        <button id="btn-global-resume" type="button" className="btn run" onClick={onResume}>
          <Play size={14} fill="currentColor" /> {t('Resume')} <Hint>{keys.togglePause}</Hint>
        </button>
      )}
      {(isRunning || isPaused) && (
        <button id="btn-global-stop" type="button" className="btn stop" onClick={onStop}>
          <Square size={13} fill="currentColor" /> {t('Stop')} <Hint>{keys.emergencyStop}</Hint>
        </button>
      )}
    </footer>
  );
}
