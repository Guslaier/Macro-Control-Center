import React, { useEffect, useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { formatClock } from '../services/macroModel.js';
import { shortcutSettings } from '../services/shortcutSettings.js';
import { Hint } from './ui';

function describe({ telemetry, connection, session, isGuardPaused, stepCount }) {
  const progress = `step ${telemetry.step} of ${stepCount}, loop ${telemetry.loop + 1}, ${formatClock(session.elapsedMs)}`;
  if (telemetry.state === 'run') return ['running', `Running: ${progress}`];
  if (telemetry.state === 'pause') return ['paused', isGuardPaused ? 'Paused because you left the window' : `Paused: ${progress}`];
  if (connection.isReady) return ['ready', stepCount ? 'Ready' : 'No steps yet'];
  if (connection.mode !== 'board') return ['offline', 'Starting'];
  return ['offline', connection.isConnected ? 'The board is starting' : 'The board is not connected'];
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
        <strong id="run-macro-name" className="ellipsis">{profile.name}</strong>
        <span id="run-state" className="run-state num" role="status"><i className="state-dot" /> <span className="ellipsis">{text}</span></span>
      </div>
      {!isRunning && !isPaused && (
        <button id="btn-global-start" type="button" className="btn run" onClick={onStart}>
          <Play size={14} fill="currentColor" /> Start <Hint>{keys.toggleRun}</Hint>
        </button>
      )}
      {isRunning && (
        <button id="btn-global-pause" type="button" className="btn pause" onClick={onPause}>
          <Pause size={14} fill="currentColor" /> Pause <Hint>{keys.togglePause}</Hint>
        </button>
      )}
      {isPaused && (
        <button id="btn-global-resume" type="button" className="btn run" onClick={onResume}>
          <Play size={14} fill="currentColor" /> Resume <Hint>{keys.togglePause}</Hint>
        </button>
      )}
      {(isRunning || isPaused) && (
        <button id="btn-global-stop" type="button" className="btn stop" onClick={onStop}>
          <Square size={13} fill="currentColor" /> Stop <Hint>{keys.emergencyStop}</Hint>
        </button>
      )}
    </footer>
  );
}
