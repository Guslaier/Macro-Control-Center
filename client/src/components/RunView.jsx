import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Pencil, Plus, Usb } from 'lucide-react';
import { estimateLoopMs, formatClock, formatDuration } from '../services/macroModel.js';
import { isHiddenMode } from '../services/inputMode.js';
import { toast } from '../services/uiBus.js';
import { countBlocks } from '../services/flowModel.js';
import { FlowLog } from './FlowLog';
import { useClock } from './FlowRunBar';
import { MacroSequence } from './MacroSequence';
import { t } from '../services/language.js';

const countSteps = (n) => (n === 1 ? t('1 step') : t('{0} steps', n));
const describeBlocks = (flow) => {
  const n = countBlocks(flow);
  return n === 1 ? t('1 block') : t('{0} blocks', n);
};

export function describeRepeat(profile) {
  if (profile.loopMode === 'once') return t('runs once');
  if (profile.loopMode !== 'count') return t('repeats until stopped');
  return profile.targetLoops === 1 ? t('repeats 1 time') : t('repeats {0} times', profile.targetLoops);
}

/** Without a board: says when there is no window or player to work in */
function TargetNotice({ connection, onOpenSettings }) {
  const { mode, windowTarget } = connection;
  const [title, text] = mode === 'mumu' ? [t('MuMu is not open'), t('Start the MuMu player. It may be covered or minimized afterwards.')]
    : !windowTarget ? [t('No window chosen'), t('Choose the window your macros should work in.')]
      : [t('{0} is not open', windowTarget), t('Open it, and do not minimize it. Other windows may cover it.')];
  return (
    <div className="notice" id="banner-target">
      <AlertTriangle size={17} />
      <div><strong>{title}</strong>{text}</div>
      <button type="button" className="btn" onClick={onOpenSettings}>{t('Settings')}</button>
    </div>
  );
}

function OfflineNotice({ connection, onConnect, onUsePc }) {
  const text = connection.isConnected
    ? t('{0} is open. Waiting for the board to answer.', connection.port)
    : connection.isReconnecting
      ? t('Looking for {0}. It connects by itself when you plug it in.', connection.port || t('the board'))
      : t('Plug in the USB cable, or choose the port in Settings.');
  return (
    <div className="notice" id="banner-offline">
      <Usb size={17} />
      <div><strong>{connection.isConnected ? t('The board is starting') : t('The board is not connected')}</strong>{text}</div>
      {!connection.isConnected && (
        <>
          {window.electronAPI && <button id="btn-use-pc" type="button" className="btn quiet" onClick={onUsePc} title={t('Windows presses the keys and moves your mouse. You can change it back in Settings.')}>{t('Use this PC instead')}</button>}
          <button id="btn-dash-connect-hardware" type="button" className="btn" onClick={() => onConnect()}>{t('Connect')}</button>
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
      toast('success', t('Log copied.'));
    } catch (e) {
      toast('error', t('The log could not be copied.'));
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
        <label title={t('Also show the status line that arrives every second')}>
          <input id="toggle-status-logs" type="checkbox" checked={showStatus} onChange={(e) => setShowStatus(e.target.checked)} /> {t('Show status lines')}
        </label>
        <button id="btn-save-logs" type="button" className="btn quiet" onClick={save} disabled={visible.length === 0}>{t('Save as file')}</button>
        <button id="btn-copy-logs" type="button" className="btn quiet" onClick={copy} disabled={visible.length === 0}>{t('Copy')}</button>
        <button id="btn-clear-logs" type="button" className="btn quiet" onClick={onClear} disabled={visible.length === 0}>{t('Clear')}</button>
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
        {visible.length === 0 ? <span className="muted">{t('Nothing yet.')}</span> : visible.map((l) => (
          <div key={l.id} className="log-line"><span className="time">{l.time}</span><span className={l.type}>{l.type}</span><span>{l.text}</span></div>
        ))}
      </div>
    </details>
  );
}

/** The chosen macro: its keys, and how far it is */
function MacroNow({ profile, telemetry, session, autoStopMinutes, onEdit }) {
  const isActive = telemetry.state === 'run' || telemetry.state === 'pause';
  const stepCount = profile.steps.length;
  const loopsToRun = profile.loopMode === 'once' ? 1 : profile.targetLoops;
  const loopMs = session.loops > 0 ? session.elapsedMs / session.loops : estimateLoopMs(profile);
  const remainingMs = Math.max(0, loopsToRun * loopMs - (isActive ? session.elapsedMs : 0));
  const hasEnd = profile.loopMode !== 'infinite' && stepCount > 0;

  return (
    <section className="panel now">
      <div className="now-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{profile.name}</h1>
          <p className="muted">
            {countSteps(stepCount)}, {describeRepeat(profile)}{stepCount > 0 && t(', about {0} each time', formatDuration(estimateLoopMs(profile)))}
          </p>
        </div>
        <button id="btn-edit-target" type="button" className="btn" onClick={onEdit}><Pencil size={13} /> {t('Edit')}</button>
      </div>

      {stepCount === 0 ? (
        <div className="now-empty">
          <p>{t('This macro has no steps. Open it and record the keys you want it to press.')}</p>
          <button type="button" className="btn primary" onClick={onEdit}>{t('Add steps')}</button>
        </div>
      ) : <MacroSequence steps={profile.steps} current={isActive ? telemetry.step : 0} />}

      <dl className="stats">
        <Stat id="run-elapsed" label={t('Time')}>{formatClock(session.elapsedMs)}</Stat>
        <Stat id="run-loops" label={t('Loops')}>{isActive ? telemetry.loop || 0 : session.loops}</Stat>
        <Stat id="run-remaining" label={isActive ? t('Time left') : t('Will take')}>{hasEnd ? `~${formatDuration(remainingMs)}` : t('No end')}</Stat>
        <Stat id="run-auto-stop" label={t('Auto-stop')}>{autoStopMinutes ? t('{0} min', autoStopMinutes) : t('Off')}</Stat>
      </dl>
    </section>
  );
}

/** The chosen flow. `state` is about this flow, or null when another one ran last. */
function FlowNow({ flow, state, connection, onEdit }) {
  useClock(!!state?.isActive);
  const elapsedMs = state ? (state.isActive ? Date.now() : state.endedAt) - state.startedAt : 0;
  const place = connection.mode === 'mumu' ? 'MuMu' : flow.process;
  return (
    <section className="panel now">
      <div className="now-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{flow.name}</h1>
          <p className="muted">{describeBlocks(flow)}, {describeRepeat(flow)}{place && t(', works in {0}', place)}</p>
        </div>
        <button id="btn-edit-target" type="button" className="btn" onClick={onEdit}><Pencil size={13} /> {t('Edit')}</button>
      </div>

      {flow.blocks.length === 0 && (
        <div className="now-empty">
          <p>{t('This flow has no blocks yet.')}</p>
          <button type="button" className="btn primary" onClick={onEdit}>{t('Add blocks')}</button>
        </div>
      )}

      <dl className="stats">
        <Stat id="run-elapsed" label={t('Time')}>{formatClock(elapsedMs)}</Stat>
        <Stat id="run-loops" label={t('Round')}>{state?.round || 0}</Stat>
        <Stat id="run-auto-stop" label={t('Always stops after')}>{t('{0} min', flow.maxMinutes)}</Stat>
      </dl>
    </section>
  );
}

/** One line of the list. Choosing it decides what Start and the hotkey run. */
function RunRow({ name, meta, isSelected, onSelect, onEdit }) {
  return (
    <div className={`macro-row ${isSelected ? 'selected' : ''}`}>
      <button type="button" role="radio" aria-checked={isSelected} className="macro-pick" onClick={onSelect} title={t('Make this the one that Start and the hotkey run')}>
        <i className="macro-dot" />
        <span className="macro-name ellipsis">{name}</span>
        <span className="macro-meta num">{meta}</span>
      </button>
      <button type="button" className="btn quiet icon" onClick={onEdit} aria-label={t('Edit {0}', name)} title={t('Edit')}><Pencil size={13} /></button>
    </div>
  );
}

/** Shows and chooses what F6 and Start run: one macro, or one flow when `flow` is set */
export function RunView({
  telemetry, connection, session, autoStopMinutes, problems, logs, onClearLogs,
  profile, profiles, onSelectProfile, onEditProfile, onCreateProfile, onConnectHardware, onUsePc, onOpenSettings,
  flow, flows, flowState, flowLines, flowProblems, onSelectFlow, onEditFlow, onCreateFlow
}) {
  const error = flow ? flow.blocks.length > 0 && flowProblems[0]?.text : profile.steps.length > 0 && problems.errors[0];
  const isOwnRun = !!flow && flowState.flowId === flow.id;
  // A flow has its own window, so the one that is chosen for macros does not matter to it
  const needsTarget = flow ? connection.mode === 'mumu' : isHiddenMode(connection.mode);

  return (
    <div className="page">
      {!connection.isReady && connection.mode === 'board' && <OfflineNotice connection={connection} onConnect={onConnectHardware} onUsePc={onUsePc} />}
      {connection.isReady && needsTarget && !telemetry.ble && <TargetNotice connection={connection} onOpenSettings={onOpenSettings} />}
      {error && <div className="notice error" id="banner-macro-error"><AlertTriangle size={15} /> <span>{error}</span></div>}

      {flow
        ? <FlowNow flow={flow} state={isOwnRun ? flowState : null} connection={connection} onEdit={() => onEditFlow(flow.id)} />
        : <MacroNow profile={profile} telemetry={telemetry} session={session} autoStopMinutes={autoStopMinutes} onEdit={() => onEditProfile(profile.id)} />}

      <section className="panel run-list" role="radiogroup" aria-label={t('What Start runs')}>
        <div className="panel-head">
          <h2>{t('Macros')}</h2>
          <button id="btn-new-macro" type="button" className="btn quiet" onClick={onCreateProfile}><Plus size={14} /> {t('New macro')}</button>
        </div>
        <div className="macro-list" id="macro-list">
          {profiles.map((p) => (
            <RunRow
              key={p.id}
              name={p.name}
              meta={p.steps.length ? `${countSteps(p.steps.length)}, ${describeRepeat(p)}` : t('Empty')}
              isSelected={!flow && p.id === profile.id}
              onSelect={() => onSelectProfile(p)}
              onEdit={() => onEditProfile(p.id)}
            />
          ))}
        </div>
        {flows.length > 0 && (
          <>
            <div className="panel-head">
              <h2>{t('Flow')}</h2>
              <button id="btn-new-flow" type="button" className="btn quiet" onClick={onCreateFlow} disabled={flowState.isActive}><Plus size={14} /> {t('New flow')}</button>
            </div>
            <div className="macro-list" id="flow-choices">
              {flows.map((f) => (
                <RunRow
                  key={f.id}
                  name={f.name}
                  meta={f.blocks.length ? `${describeBlocks(f)}, ${describeRepeat(f)}` : t('Empty')}
                  isSelected={f.id === flow?.id}
                  onSelect={() => onSelectFlow(f)}
                  onEdit={() => onEditFlow(f.id)}
                />
              ))}
            </div>
          </>
        )}
      </section>

      <FlowLog lines={isOwnRun ? flowLines : []} isActive={flowState.isActive} />

      <BoardLog logs={logs} onClear={onClearLogs} title={connection.mode === 'board' ? t('Board log') : t('Log')} />
    </div>
  );
}
