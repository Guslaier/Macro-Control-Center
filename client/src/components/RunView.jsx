import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Pencil, Plus, Usb } from 'lucide-react';
import { estimateLoopMs, formatClock, formatDuration } from '../services/macroModel.js';
import { isHiddenMode } from '../services/inputMode.js';
import { toast } from '../services/uiBus.js';
import { MacroSequence } from './MacroSequence';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function describeRepeat(profile) {
  if (profile.loopMode === 'once') return 'runs once';
  return profile.loopMode === 'count' ? `repeats ${plural(profile.targetLoops, 'time')}` : 'repeats until stopped';
}

/** Without a board: says when there is no window or player to work in */
function TargetNotice({ connection, onOpenSettings }) {
  const { mode, windowTarget } = connection;
  const [title, text] = mode === 'mumu' ? ['MuMu is not open', 'Start the MuMu player. It may be covered or minimized afterwards.']
    : !windowTarget ? ['No window chosen', 'Choose the window your macros should work in.']
      : [`${windowTarget} is not open`, 'Open it, and do not minimize it. Other windows may cover it.'];
  return (
    <div className="notice" id="banner-target">
      <AlertTriangle size={17} />
      <div><strong>{title}</strong>{text}</div>
      <button type="button" className="btn" onClick={onOpenSettings}>Settings</button>
    </div>
  );
}

function OfflineNotice({ connection, onConnect, onUsePc }) {
  const text = connection.isConnected
    ? `${connection.port} is open. Waiting for the board to answer.`
    : connection.isReconnecting
      ? `Looking for ${connection.port || 'the board'}. It connects by itself when you plug it in.`
      : 'Plug in the USB cable, or choose the port in Settings.';
  return (
    <div className="notice" id="banner-offline">
      <Usb size={17} />
      <div><strong>{connection.isConnected ? 'The board is starting' : 'The board is not connected'}</strong>{text}</div>
      {!connection.isConnected && (
        <>
          {window.electronAPI && <button id="btn-use-pc" type="button" className="btn quiet" onClick={onUsePc} title="Windows presses the keys and moves your mouse. You can change it back in Settings.">Use this PC instead</button>}
          <button id="btn-dash-connect-hardware" type="button" className="btn" onClick={() => onConnect()}>Connect</button>
        </>
      )}
    </div>
  );
}

function Stat({ id, label, children }) {
  return <div className="stat"><dt>{label}</dt><dd id={id}>{children}</dd></div>;
}

function BoardLog({ logs, onClear, title }) {
  const [showStatus, setShowStatus] = useState(false);
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const followRef = useRef(true);
  const visible = showStatus ? logs : logs.filter((l) => !l.isStatus);

  // Follow new lines, unless the user has scrolled up to read something
  useEffect(() => {
    if (boxRef.current && followRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [visible.length, logs, open]);

  const asText = () => visible.map((l) => `[${l.time}] [${l.type}] ${l.text}`).join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText());
      toast('success', 'Log copied.');
    } catch (e) {
      toast('error', 'The log could not be copied.');
    }
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([asText()], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `macro-log-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return (
    <details className="panel log" id="board-log" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={14} /> <h2>{title}</h2>
        <span className="log-last ellipsis">{open ? '' : visible[visible.length - 1]?.text}</span>
      </summary>
      <div className="log-tools">
        <label title="Also show the status line that arrives every second">
          <input id="toggle-status-logs" type="checkbox" checked={showStatus} onChange={(e) => setShowStatus(e.target.checked)} /> Show status lines
        </label>
        <button id="btn-save-logs" type="button" className="btn quiet" onClick={save} disabled={visible.length === 0}>Save as file</button>
        <button id="btn-copy-logs" type="button" className="btn quiet" onClick={copy} disabled={visible.length === 0}>Copy</button>
        <button id="btn-clear-logs" type="button" className="btn quiet" onClick={onClear} disabled={visible.length === 0}>Clear</button>
      </div>
      <div
        className="log-lines"
        id="telemetry-terminal-window"
        ref={boxRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {visible.length === 0 ? <span className="muted">Nothing yet.</span> : visible.map((l) => (
          <div key={l.id} className="log-line"><span className="time">{l.time}</span><span className={l.type}>{l.type}</span><span>{l.text}</span></div>
        ))}
      </div>
    </details>
  );
}

export function RunView({
  telemetry, connection, session, autoStopMinutes, problems, logs, onClearLogs,
  profile, profiles, onSelectProfile, onEditProfile, onCreateProfile, onConnectHardware, onUsePc, onOpenSettings
}) {
  const isActive = telemetry.state === 'run' || telemetry.state === 'pause';
  const stepCount = profile.steps.length;
  const loopsToRun = profile.loopMode === 'once' ? 1 : profile.targetLoops;
  const loopMs = session.loops > 0 ? session.elapsedMs / session.loops : estimateLoopMs(profile);
  const remainingMs = Math.max(0, loopsToRun * loopMs - (isActive ? session.elapsedMs : 0));
  const hasEnd = profile.loopMode !== 'infinite' && stepCount > 0;

  return (
    <div className="page">
      {!connection.isReady && connection.mode === 'board' && <OfflineNotice connection={connection} onConnect={onConnectHardware} onUsePc={onUsePc} />}
      {connection.isReady && isHiddenMode(connection.mode) && !telemetry.ble && <TargetNotice connection={connection} onOpenSettings={onOpenSettings} />}
      {stepCount > 0 && problems.errors.length > 0 && (
        <div className="notice error" id="banner-macro-error"><AlertTriangle size={15} /> <span>{problems.errors[0]}</span></div>
      )}

      <section className="panel now">
        <div className="now-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1>{profile.name}</h1>
            <p className="muted">
              {plural(stepCount, 'step')}, {describeRepeat(profile)}{stepCount > 0 && `, about ${formatDuration(estimateLoopMs(profile))} each time`}
            </p>
          </div>
          <button id="btn-edit-target" type="button" className="btn" onClick={() => onEditProfile(profile.id)}><Pencil size={13} /> Edit</button>
        </div>

        {stepCount === 0 ? (
          <div className="now-empty">
            <p>This macro has no steps. Open it and record the keys you want it to press.</p>
            <button type="button" className="btn primary" onClick={() => onEditProfile(profile.id)}>Add steps</button>
          </div>
        ) : <MacroSequence steps={profile.steps} current={isActive ? telemetry.step : 0} />}

        <dl className="stats">
          <Stat id="run-elapsed" label="Time">{formatClock(session.elapsedMs)}</Stat>
          <Stat id="run-loops" label="Loops">{isActive ? telemetry.loop || 0 : session.loops}</Stat>
          <Stat id="run-remaining" label={isActive ? 'Time left' : 'Will take'}>{hasEnd ? `~${formatDuration(remainingMs)}` : 'No end'}</Stat>
          <Stat id="run-auto-stop" label="Auto-stop">{autoStopMinutes ? `${autoStopMinutes} min` : 'Off'}</Stat>
        </dl>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Macros</h2>
          <button id="btn-new-macro" type="button" className="btn quiet" onClick={onCreateProfile}><Plus size={14} /> New macro</button>
        </div>
        <div className="macro-list" id="macro-list" role="radiogroup" aria-label="Macro that Start runs">
          {profiles.map((p) => {
            const isSelected = p.id === profile.id;
            return (
              <div key={p.id} className={`macro-row ${isSelected ? 'selected' : ''}`}>
                <button type="button" role="radio" aria-checked={isSelected} className="macro-pick" onClick={() => onSelectProfile(p.id)} title="Make this the macro that Start runs">
                  <i className="macro-dot" />
                  <span className="macro-name ellipsis">{p.name}</span>
                  <span className="macro-meta num">{p.steps.length ? `${plural(p.steps.length, 'step')}, ${describeRepeat(p)}` : 'Empty'}</span>
                </button>
                <button type="button" className="btn quiet icon" onClick={() => onEditProfile(p.id)} aria-label={`Edit ${p.name}`} title="Edit"><Pencil size={13} /></button>
              </div>
            );
          })}
        </div>
      </section>

      <BoardLog logs={logs} onClear={onClearLogs} title={connection.mode === 'board' ? 'Board log' : 'Log'} />
    </div>
  );
}
