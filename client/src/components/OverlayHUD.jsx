import React, { useState, useEffect } from 'react';
import { Bell, Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { serialManager } from '../services/serialManager.js';
import { profileStorage } from '../services/profileStorage.js';
import { flowStorage } from '../services/flowStorage.js';
import { runTarget } from '../services/runTarget.js';
import { focusGuardService } from '../services/focusGuardService.js';
import { isHiddenMode, modeInfo } from '../services/inputMode.js';
import { Switch } from './ui';
import { WindowPicker } from './WindowPicker';
import { t, useLanguage } from '../services/language.js';

const getTargetProfile = () => {
  const id = profileStorage.getActiveProfileId();
  return profileStorage.getProfiles().find((p) => p.id === id);
};

/** The chosen flow while nothing runs, or null when a macro is chosen */
const getIdleFlow = () => {
  const id = runTarget.getFlowId();
  const flow = id && flowStorage.load().flows.find((f) => f.id === id);
  return flow ? { name: flow.name, mode: 'idle', round: 0, text: '' } : null;
};

// The main window owns the macro. The HUD only shows its state and passes on button presses.
const sendToMainWindow = (cmd) => window.electronAPI?.sendOverlayCommand(cmd);

export function OverlayHUD() {
  const [board, setBoard] = useState(serialManager.telemetry);
  const [liveMacro, setLiveMacro] = useState(null); // a macro with mouse steps, as told by the main window
  const [guard, setGuard] = useState(() => focusGuardService.getState());
  const [profile, setProfile] = useState(getTargetProfile);
  const [focusWindow, setFocusWindow] = useState({ process: '', title: '', isSelf: false });
  const [runningFlow, setRunningFlow] = useState(null); // as told by the main window
  const [idleFlow, setIdleFlow] = useState(getIdleFlow);
  const [mode, setMode] = useState(serialManager.mode);
  const [alert, setAlert] = useState(null);
  useLanguage();

  useEffect(() => {
    const api = window.electronAPI;
    const showFocus = (focus) => { if (focus?.process) setFocusWindow(focus); };
    api?.getFocusedWindow().then(showFocus).catch(() => {});
    api?.currentAlert?.().then((now) => { if (now) setAlert(now); }).catch(() => {});
    const unsubs = [
      serialManager.onTelemetry(setBoard),
      serialManager.onConnectionChange((connection) => setMode(connection.mode)),
      focusGuardService.subscribe(setGuard),
      profileStorage.onChange(() => setProfile(getTargetProfile())),
      runTarget.onChange(() => setIdleFlow(getIdleFlow())),
      flowStorage.onChange(() => setIdleFlow(getIdleFlow())),
      api?.onMessage((message) => {
        if (message?.type === 'guard') focusGuardService.setMirroredAutoPause(message.isAutoPaused);
        else if (message?.type === 'flow') setRunningFlow(message.flow);
        else if (message?.type === 'macro') setLiveMacro(message.macro);
        else if (message?.type === 'alert') setAlert(message.alert);
      }),
      api?.onFocusChanged(showFocus)
    ];
    return () => unsubs.forEach((unsub) => unsub?.());
  }, []);

  const telemetry = { ...board, ...liveMacro };
  const isRunning = telemetry.state === 'run';
  const isPaused = telemetry.state === 'pause';
  const isActive = isRunning || isPaused;
  const stepCount = profile?.steps.length || 0;
  const step = isActive ? telemetry.step : 0;
  const mood = telemetry.isAway ? 'paused' : isRunning ? 'running' : isPaused ? 'paused' : 'ready';
  const text = guard.isAutoPaused && !isHiddenMode(mode) ? t('Paused, window left') : telemetry.isAway ? t('Waiting') : isRunning ? t('Running') : isPaused ? t('Paused') : t('Stopped');

  const stop = () => {
    sendToMainWindow('STOP');
    window.electronAPI?.hideOverlay();
  };

  const modeText = <span id="hud-mode" className="ellipsis small muted">{t(modeInfo(mode).name)}{t(', your own mouse stays free')}</span>;
  const flow = runningFlow || (isActive ? null : idleFlow);
  if (alert) {
    const close = () => window.electronAPI?.closeAlert();
    return (
      <div id="hud-alert" role="alert" className={`hud alert ${alert.kind}`}>
        <div className="hud-top">
          <Bell size={14} />
          <span className="hud-name ellipsis">{alert.title}</span>
          {(runningFlow || isActive) && <button id="hud-stop" type="button" className="btn stop" onClick={stop}><Square size={11} fill="currentColor" /> {t('Stop')}</button>}
          <button id="hud-alert-close" type="button" className="btn quiet icon" onClick={close} aria-label={t('Close')} title={t('Close')}><X size={14} /></button>
        </div>
        <p className="hud-alert-text">{alert.text}</p>
      </div>
    );
  }
  if (flow) {
    const isFlowIdle = flow.mode === 'idle';
    const isFlowPaused = flow.mode === 'pause';
    return (
      <div className={`hud ${isFlowIdle ? 'ready' : flow.mode === 'run' ? 'running' : 'paused'}`}>
        <div className="hud-top">
          <i className="state-dot" />
          <span id="hud-state" className="hud-state">{isFlowIdle ? t('Stopped') : isFlowPaused ? t('Paused') : flow.mode === 'away' ? t('Waiting') : flow.isDry ? t('Trying') : t('Running')}</span>
          <span className="hud-name ellipsis">{flow.name}</span>
          {isFlowIdle && <button type="button" className="btn quiet icon" onClick={() => sendToMainWindow('UNSTICK')} aria-label={t('Release all keys')} title={t('Release all keys')}><RotateCcw size={13} /></button>}
          <button type="button" className="btn quiet icon" onClick={() => window.electronAPI?.hideOverlay()} aria-label={t('Hide this panel')} title={t('Hide this panel')}><X size={14} /></button>
        </div>
        <div className="hud-mid">
          <span className="hud-count">{t('Round')} <b>{flow.round}</b></span>
          <button id="hud-pause" type="button" className={`btn ${isFlowPaused ? 'run' : 'pause'}`} onClick={() => sendToMainWindow(isFlowPaused ? 'RESUME' : 'PAUSE')} disabled={isFlowIdle}>
            {isFlowPaused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />} {isFlowPaused ? t('Resume') : t('Pause')}
          </button>
          <button id="hud-stop" type="button" className="btn stop" onClick={stop} title={t('Stop the flow and hide this panel')}><Square size={11} fill="currentColor" /> {t('Stop')}</button>
        </div>
        <div className="hud-guard">
          {isFlowIdle && isHiddenMode(mode) ? modeText : <span id="hud-flow-text" className="ellipsis small muted">{flow.mode === 'away' ? t('Open {0} to go on', (flow.inputMode || mode) === 'mumu' ? 'MuMu' : flow.process) : flow.text}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className={`hud ${mood}`}>
      <div className="hud-progress"><i style={{ width: `${stepCount ? Math.min(100, (step / stepCount) * 100) : 0}%` }} /></div>
      <div className="hud-top">
        <i className="state-dot" />
        <span id="hud-state" className="hud-state">{text}</span>
        <span className="hud-name ellipsis">{profile?.name}</span>
        <button type="button" className="btn quiet icon" onClick={() => sendToMainWindow('UNSTICK')} aria-label={t('Release all keys')} title={t('Release all keys')}><RotateCcw size={13} /></button>
        <button type="button" className="btn quiet icon" onClick={() => window.electronAPI?.hideOverlay()} aria-label={t('Hide this panel')} title={t('Hide this panel')}><X size={14} /></button>
      </div>
      <div className="hud-mid">
        <span className="hud-count">{t('Loop')} <b>{telemetry.loop + (isActive ? 1 : 0)}</b>{t(', step')} <b>{step}</b>/{stepCount}</span>
        <button id="hud-pause" type="button" className={`btn ${isPaused ? 'run' : 'pause'}`} onClick={() => sendToMainWindow(isPaused ? 'RESUME' : 'PAUSE')} disabled={!isActive}>
          {isPaused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />} {isPaused ? t('Resume') : t('Pause')}
        </button>
        <button id="hud-stop" type="button" className="btn stop" onClick={stop} title={t('Stop the macro and hide this panel')}><Square size={11} fill="currentColor" /> {t('Stop')}</button>
      </div>
      <div className="hud-guard">
        {isHiddenMode(mode) ? modeText : (
          <>
            <Switch id="hud-guard" checked={guard.enabled} onChange={(on) => focusGuardService.setEnabled(on)} label={t('Pause when I leave the window')} />
            {guard.enabled
              ? <WindowPicker id="hud-window" target={guard.target} extra={focusWindow.isSelf ? '' : focusWindow.process} />
              : <label htmlFor="hud-guard">{t('Pause when I leave the window')}</label>}
          </>
        )}
      </div>
    </div>
  );
}

export default OverlayHUD;
