import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Pencil, Plus, Usb } from 'lucide-react';
import { estimateLoopMs, formatClock, formatDuration } from '../services/macroModel.js';
import { toast } from '../services/uiBus.js';
import { MacroSequence } from './MacroSequence';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function describeRepeat(profile) {
  if (profile.loopMode === 'once') return 'runs once';
  return profile.loopMode === 'count' ? `repeats ${plural(profile.targetLoops, 'time')}` : 'repeats until stopped';
}

function OfflineNotice({ connection, onConnect }) {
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
        <button id="btn-dash-connect-hardware" type="button" className="btn" onClick={() => onConnect()}>Connect</button>
      )}
    </div>
  );
}

function Stat({ id, label, children }) {
  return <div className="stat"><dt>{label}</dt><dd id={id}>{children}</dd></div>;
}

function BoardLog({ logs, onClear }) {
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
        <ChevronRight size={14} /> <h2>Board log</h2>
        <span className="log-last ellipsis">{open ? '' : visible[visible.length - 1]?.text}</span>
      </summary>
      <div className="log-tools">
        <label title="Also show the status line the board sends every second">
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
  profile, profiles, onSelectProfile, onEditProfile, onCreateProfile, onConnectHardware
}) {
  const isActive = telemetry.state === 'run' || telemetry.state === 'pause';
  const stepCount = profile.steps.length;
  const loopsToRun = profile.loopMode === 'once' ? 1 : profile.targetLoops;
  const loopMs = session.loops > 0 ? session.elapsedMs / session.loops : estimateLoopMs(profile);
  const remainingMs = Math.max(0, loopsToRun * loopMs - (isActive ? session.elapsedMs : 0));
  const hasEnd = profile.loopMode !== 'infinite' && stepCount > 0;

  return (
    <div className="page">
      {!connection.isReady && <OfflineNotice connection={connection} onConnect={onConnectHardware} />}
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

      <BoardLog logs={logs} onClear={onClearLogs} />
    </div>
  );
}
