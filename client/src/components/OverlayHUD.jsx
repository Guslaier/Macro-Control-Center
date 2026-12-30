import React, { useState, useEffect } from 'react';
import { Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { serialManager } from '../services/serialManager.js';
import { profileStorage } from '../services/profileStorage.js';
import { focusGuardService } from '../services/focusGuardService.js';
import { Switch } from './ui';
import { WindowPicker } from './WindowPicker';

const getTargetProfile = () => {
  const id = profileStorage.getActiveProfileId();
  return profileStorage.getProfiles().find((p) => p.id === id);
};

// The main window owns the macro. The HUD only shows its state and passes on button presses.
const sendToMainWindow = (cmd) => window.electronAPI?.sendOverlayCommand(cmd);

export function OverlayHUD() {
  const [telemetry, setTelemetry] = useState(serialManager.telemetry);
  const [guard, setGuard] = useState(() => focusGuardService.getState());
  const [profile, setProfile] = useState(getTargetProfile);
  const [focusWindow, setFocusWindow] = useState({ process: '', title: '', isSelf: false });

  useEffect(() => {
    const api = window.electronAPI;
    const showFocus = (focus) => { if (focus?.process) setFocusWindow(focus); };
    api?.getFocusedWindow().then(showFocus).catch(() => {});
    const unsubs = [
      serialManager.onTelemetry(setTelemetry),
      focusGuardService.subscribe(setGuard),
      profileStorage.onChange(() => setProfile(getTargetProfile())),
      api?.onMessage((message) => {
        if (message?.type === 'guard') focusGuardService.setMirroredAutoPause(message.isAutoPaused);
      }),
      api?.onFocusChanged(showFocus)
    ];
    return () => unsubs.forEach((unsub) => unsub?.());
  }, []);

  const isRunning = telemetry.state === 'run';
  const isPaused = telemetry.state === 'pause';
  const isActive = isRunning || isPaused;
  const stepCount = profile?.steps.length || 0;
  const step = isActive ? telemetry.step : 0;
  const mood = isRunning ? 'running' : isPaused ? 'paused' : 'ready';
  const text = guard.isAutoPaused ? 'Paused, window left' : isRunning ? 'Running' : isPaused ? 'Paused' : 'Stopped';

  const stop = () => {
    sendToMainWindow('STOP');
    window.electronAPI?.hideOverlay();
  };

  return (
    <div className={`hud ${mood}`}>
      <div className="hud-progress"><i style={{ width: `${stepCount ? Math.min(100, (step / stepCount) * 100) : 0}%` }} /></div>
      <div className="hud-top">
        <i className="state-dot" />
        <span id="hud-state" className="hud-state">{text}</span>
        <span className="hud-name ellipsis">{profile?.name}</span>
        <button type="button" className="btn quiet icon" onClick={() => sendToMainWindow('UNSTICK')} aria-label="Release all keys" title="Release all keys"><RotateCcw size={13} /></button>
        <button type="button" className="btn quiet icon" onClick={() => window.electronAPI?.hideOverlay()} aria-label="Hide this panel" title="Hide this panel"><X size={14} /></button>
      </div>
      <div className="hud-mid">
        <span className="hud-count">Loop <b>{telemetry.loop + (isActive ? 1 : 0)}</b>, step <b>{step}</b>/{stepCount}</span>
        <button id="hud-pause" type="button" className={`btn ${isPaused ? 'run' : 'pause'}`} onClick={() => sendToMainWindow(isPaused ? 'RESUME' : 'PAUSE')} disabled={!isActive}>
          {isPaused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />} {isPaused ? 'Resume' : 'Pause'}
        </button>
        <button id="hud-stop" type="button" className="btn stop" onClick={stop} title="Stop the macro and hide this panel"><Square size={11} fill="currentColor" /> Stop</button>
      </div>
      <div className="hud-guard">
        <Switch id="hud-guard" checked={guard.enabled} onChange={(on) => focusGuardService.setEnabled(on)} label="Pause when I leave the window" />
        {guard.enabled
          ? <WindowPicker id="hud-window" target={guard.target} extra={focusWindow.isSelf ? '' : focusWindow.process} />
          : <label htmlFor="hud-guard">Pause when I leave the window</label>}
      </div>
    </div>
  );
}

export default OverlayHUD;
