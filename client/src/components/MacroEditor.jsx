import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AlertTriangle, ChevronDown, Copy, Crosshair, Download, Eraser, GripVertical, Keyboard, Lock, Mouse, MousePointerClick, Plus, Redo2, Trash2, Type, Undo2, Upload
} from 'lucide-react';
import { resolveKey, resolveKeyFromEvent } from '../services/keyCatalog.js';
import {
  MAX_DURATION_MS, MIN_DURATION_MS, MAX_JITTER_MS, MAX_LOOPS, MAX_NOTCHES, MAX_REST_INTERVAL,
  analyzeProfile, estimateLoopMs, formatDuration, needsKey, newId, normalizeStep, usesMouse
} from '../services/macroModel.js';
import { heldRail } from '../services/heldRail.js';
import { eventsToSteps } from '../services/recorder.js';
import { textToSteps } from '../services/textToSteps.js';
import { suspendGlobalShortcuts } from '../services/shortcutSettings.js';
import { askConfirm, toast } from '../services/uiBus.js';
import { KeyPicker } from './KeyPicker';
import { KeyCap, MacroSequence } from './MacroSequence';
import { NumberField } from './NumberField';
import { Menu, Segmented } from './ui';
import { t, useLanguage } from '../services/language.js';

const HISTORY_LIMIT = 100;
const COALESCE_MS = 800; // quick edits of one field undo together
const MAX_PROBLEMS_SHOWN = 3;
const PICK_SECONDS = 5; // time to bring the mouse to a spot, also in another window
const LOOP_OPTIONS = [['infinite', 'Until stopped'], ['count', 'Number of times'], ['once', 'Once']];

const withNewIds = (steps) => steps.map((s) => ({ ...s, id: newId('step') }));

/** The open draft with undo/redo. `edit(fields, group)` merges fast edits of the same group. */
function useDraft(savedProfile) {
  const [draft, setDraft] = useState(savedProfile);
  const draftRef = useRef(savedProfile); // always current, also inside one event
  const history = useRef({ past: [], future: [], group: null, at: 0 });

  const show = (next) => {
    draftRef.current = next;
    setDraft(next);
  };

  const edit = useCallback((change, group = null) => {
    const h = history.current;
    const now = Date.now();
    const current = draftRef.current;
    const fields = typeof change === 'function' ? change(current) : change;
    if (!(group && group === h.group && now - h.at < COALESCE_MS)) {
      h.past = [...h.past.slice(-HISTORY_LIMIT + 1), current];
    }
    h.future = [];
    h.group = group;
    h.at = now;
    show({ ...current, ...fields });
  }, []);

  const step = (from, to) => {
    const h = history.current;
    if (h[from].length === 0) return;
    const next = h[from][h[from].length - 1];
    h[from] = h[from].slice(0, -1);
    h[to] = [...h[to], draftRef.current];
    h.group = null;
    show(next);
  };

  return {
    draft,
    draftRef,
    edit,
    undo: () => step('past', 'future'),
    redo: () => step('future', 'past'),
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0
  };
}

const NEW_STEPS = {
  TAP: { action: 'TAP', key: '1', duration: 60, jitter: 15 },
  DELAY: { action: 'DELAY', duration: 200, jitter: 40 },
  MOUSE_LEFT: { action: 'TAP', key: 'MOUSE_LEFT', duration: 60, jitter: 15 },
  MOUSE_RIGHT: { action: 'TAP', key: 'MOUSE_RIGHT', duration: 60, jitter: 15 },
  MOUSE_MIDDLE: { action: 'TAP', key: 'MOUSE_MIDDLE', duration: 60, jitter: 15 },
  SCROLL: { action: 'SCROLL', amount: -3 },
  MOVE: { action: 'MOVE' }
};

/** The spot on the screen. It is taken from where the mouse is after a countdown, so it can be in any window. */
function SpotFields({ step, index, countdown, onEdit, onPickSpot }) {
  const isChosen = step.x !== null && step.y !== null;
  return (
    <div className="step-mouse">
      <button type="button" className={`btn ${isChosen || countdown ? '' : 'primary'}`} data-field="spot" onClick={() => onPickSpot(step.id)} title={countdown ? t('Click to cancel') : t('Click, then put the mouse on the spot. It is taken after {0} seconds.', PICK_SECONDS)}>
        <Crosshair size={13} /> {countdown ? <span className="num">{countdown}</span> : isChosen ? t('Change') : t('Choose a spot')}
      </button>
      {isChosen && ['x', 'y'].map((axis) => (
        <label key={axis}>{axis.toUpperCase()} <NumberField min={-32768} max={32767} value={step[axis]} onCommit={(n) => onEdit(index, { [axis]: n }, `${axis}-${step.id}`)} aria-label={axis.toUpperCase()} /></label>
      ))}
    </div>
  );
}

function ScrollFields({ step, index, onEdit }) {
  const size = Math.abs(step.amount);
  return (
    <div className="step-mouse">
      <Segmented label={t('Direction')} value={step.amount > 0} options={[[false, t('Down')], [true, t('Up')]]} onChange={(up) => onEdit(index, { amount: up ? size : -size })} />
      <NumberField min={1} max={MAX_NOTCHES} value={size} onCommit={(n) => onEdit(index, { amount: step.amount > 0 ? n : -n }, `amount-${step.id}`)} aria-label={t('How far')} /> {t('notches')}
    </div>
  );
}

const StepRow = React.memo(function StepRow({
  step, index, rail, countdown, onPickSpot, isCapturing, isDragged, isDropTarget, onEdit, onRemove, onDuplicate, onCapture, onOpenPicker,
  onDragStart, onDragOver, onDrop, onDragEnd
}) {
  useLanguage(); // draws it again, although none of its own data changed
  const rowRef = useRef(null);
  const isTimed = step.action === 'TAP' || step.action === 'DELAY';
  const className = ['step-grid', 'step-row', isCapturing && 'capturing', isDragged && 'dragged', isDropTarget && 'drop-target']
    .filter(Boolean).join(' ');

  return (
    <div ref={rowRef} className={className} data-rail={rail || undefined} onDragOver={(e) => onDragOver(e, index)} onDrop={(e) => onDrop(e, index)}>
      {/* Only the handle drags, so text in the row can still be selected with the mouse */}
      <div
        className="step-handle"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setDragImage(rowRef.current, 10, 10);
          onDragStart(e, index);
        }}
        onDragEnd={onDragEnd}
        title={t('Drag to move this step')}
      >
        <GripVertical size={12} /> {index + 1}
      </div>

      <select value={step.action} aria-label={t('Step {0} action', index + 1)} onChange={(e) => onEdit(index, { action: e.target.value })}>
        <option value="TAP">{t('Tap')}</option>
        <option value="DOWN">{t('Hold')}</option>
        <option value="UP">{t('Release')}</option>
        <option value="DELAY">{t('Wait')}</option>
        <option value="SCROLL">{t('Scroll')}</option>
        <option value="MOVE">{t('Go to spot')}</option>
      </select>

      {step.action === 'MOVE' && <SpotFields step={step} index={index} countdown={countdown} onEdit={onEdit} onPickSpot={onPickSpot} />}
      {step.action === 'SCROLL' && <ScrollFields step={step} index={index} onEdit={onEdit} />}
      {step.action === 'DELAY' && <span className="step-none">{t('No key')}</span>}
      {needsKey(step) && (
        <div className="step-key">
          <button type="button" className="step-key-set" onClick={() => onCapture(isCapturing ? null : index)} title={isCapturing ? t('Press the key now. Click to cancel.') : t('Click, then press a key')}>
            {isCapturing ? <strong>{t('Press a key')}</strong> : <KeyCap step={step} />}
          </button>
          <button type="button" className="btn quiet icon" style={{ width: 26, height: 26 }} onClick={() => onOpenPicker(index)} aria-label={t('Choose from a list of keys')} title={t('Choose from a list of keys')}>
            <Keyboard size={14} />
          </button>
        </div>
      )}

      {isTimed && (
        <>
          <NumberField
            min={MIN_DURATION_MS}
            max={MAX_DURATION_MS}
            value={step.duration}
            onCommit={(duration) => onEdit(index, { duration }, `duration-${step.id}`)}
            aria-label={t('Milliseconds')}
            title={step.action === 'TAP' ? t('How long the key is pressed (ms)') : t('How long to wait (ms)')}
          />
          <NumberField
            min={0}
            max={MAX_JITTER_MS}
            value={step.jitter}
            onCommit={(jitter) => onEdit(index, { jitter }, `jitter-${step.id}`)}
            aria-label={t('Timing variation in milliseconds')}
            title={t('Timing variation (±ms)')}
          />
        </>
      )}
      {(step.action === 'DOWN' || step.action === 'UP') && <span className="step-none step-instant" title={t('Add a Wait step after it to keep the key down')}>{t('Instant')}</span>}

      <input
        type="text"
        value={step.note || ''}
        maxLength={200}
        placeholder={t('Note')}
        aria-label={t('Step {0} note', index + 1)}
        onChange={(e) => onEdit(index, { note: e.target.value }, `note-${step.id}`)}
      />

      <div className="step-actions">
        <button type="button" className="btn quiet icon" onClick={() => onDuplicate(index)} aria-label={t('Duplicate step')} title={t('Duplicate step')}><Copy size={13} /></button>
        <button type="button" className="btn quiet icon" onClick={() => onRemove(index)} aria-label={t('Delete step')} title={t('Delete step')}><Trash2 size={13} /></button>
      </div>
    </div>
  );
});

function RecorderPanel({ isRecording, steps, jitter, setJitter, append, setAppend, onInsert, onCancel, onStop, onAgain }) {
  return (
    <div className={`tool-panel ${isRecording ? 'recording' : ''}`}>
      <div className="tool-head">
        {isRecording && <i className="rec-dot" />}
        <strong>{isRecording ? t('Recording. Press Esc when you are done.') : t('Recording finished')}</strong>
        {isRecording
          ? <button type="button" id="btn-stop-recording" className="btn" onClick={onStop}>{t('Finish')}</button>
          : <button type="button" className="btn quiet" onClick={onAgain}>{t('Record again')}</button>}
        <button type="button" id="btn-cancel-recording" className="btn quiet" onClick={onCancel}>{t('Discard')}</button>
        <button type="button" id="btn-apply-recorded" className="btn primary" disabled={steps.length === 0} onClick={onInsert}>{t('Add')} {steps.length} {t('steps')}</button>
      </div>
      <div className="rec-preview">
        {steps.length === 0 ? t('Press the keys you want. Keys pressed together are kept as a combo.') : <MacroSequence steps={steps} followEnd />}
      </div>
      <div className="panel-options">
        <label><input type="checkbox" checked={jitter} onChange={(e) => setJitter(e.target.checked)} /> {t('Add timing variation')}</label>
        <label><input type="checkbox" checked={append} onChange={(e) => setAppend(e.target.checked)} /> {t('Keep the steps already here')}</label>
      </div>
    </div>
  );
}

function TextPanel({ onInsert, onClose }) {
  const [text, setText] = useState('');
  const [holdMs, setHoldMs] = useState(40);
  const [gapMs, setGapMs] = useState(40);
  const { steps, unsupported } = useMemo(() => textToSteps(text, { holdMs, gapMs }), [text, holdMs, gapMs]);

  return (
    <div className="tool-panel">
      <div className="tool-head">
        <strong>{t('Type text')}</strong>
        <button type="button" className="btn quiet" onClick={onClose}>{t('Close')}</button>
        <button type="button" id="btn-insert-text" className="btn primary" disabled={steps.length === 0} onClick={() => onInsert(steps)}>{t('Add')} {steps.length} {t('steps')}</button>
      </div>
      <textarea id="input-text-to-steps" rows={2} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Text the macro should type. A new line presses Enter.')} />
      <div className="panel-options">
        <label>{t('Press for')} <NumberField min={MIN_DURATION_MS} max={1000} value={holdMs} onCommit={setHoldMs} /> {t('ms')}</label>
        <label>{t('Between keys')} <NumberField min={0} max={5000} value={gapMs} onCommit={setGapMs} /> {t('ms')}</label>
        <span className="small">{t('Uses a US keyboard layout.')}</span>
      </div>
      {unsupported.length > 0 && (
        <div className="notice" style={{ marginTop: 8 }}><AlertTriangle size={14} /> <span>{t('Skipped, not on a US layout:')} {unsupported.slice(0, 12).join(' ')}</span></div>
      )}
    </div>
  );
}

/** Give this a `key` of the profile id: switching profiles starts with a fresh draft and history. */
export function MacroEditor({
  isVisible,
  profile: savedProfile,
  profiles,
  targetProfileId,
  telemetry,
  limits,
  mode,
  onDirtyChange,
  onSaveProfile,
  onUseAsTarget,
  onSelectProfile,
  onCreateProfile,
  onDuplicateProfile,
  onDeleteProfile,
  onExportProfile,
  onImportProfile
}) {
  const { draft, draftRef, edit, undo, redo, canUndo, canRedo } = useDraft(savedProfile);
  const language = useLanguage();
  const isDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(savedProfile), [draft, savedProfile]);
  const problems = useMemo(() => analyzeProfile(draft, limits, mode), [draft, limits, mode, language]);
  const isLiveMacro = usesMouse(draft);

  const [capturingIdx, setCapturingIdx] = useState(null);
  const [pickerIdx, setPickerIdx] = useState(null);
  const [picking, setPicking] = useState(null); // { id, left }: the step that waits for its spot, and for how many seconds
  const [draggedIdx, setDraggedIdx] = useState(null);
  const [dropIdx, setDropIdx] = useState(null);

  const [recorder, setRecorder] = useState('off'); // 'off' | 'recording' | 'review'
  const [events, setEvents] = useState([]);
  const [jitter, setJitter] = useState(true);
  const [append, setAppend] = useState(true);
  const recordedSteps = useMemo(() => eventsToSteps(events, { jitter }), [events, jitter]);
  const [showTextPanel, setShowTextPanel] = useState(false);

  const listRef = useRef(null);
  const scrollToEndRef = useRef(false);

  const isTarget = draft.id === targetProfileId;
  const isRunning = telemetry.state === 'run' || telemetry.state === 'pause';
  const isLocked = isTarget && isRunning;
  const isCapturing = recorder === 'recording' || capturingIdx !== null || pickerIdx !== null;

  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);

  // --- Saving ---
  const save = () => {
    document.activeElement?.blur?.(); // lets a number field that is still being typed in finish
    if (isLocked) return null;
    const saved = onSaveProfile(draftRef.current);
    if (saved && JSON.stringify(saved) !== JSON.stringify(draftRef.current)) edit(saved);
    return saved;
  };
  const saveAndUse = () => {
    const saved = save();
    if (saved) onUseAsTarget(saved);
  };

  const confirmLosingEdits = async () => !isDirty || askConfirm({
    title: t('Unsaved changes'),
    message: t('"{0}" has changes that are not saved. Continue without them?', draft.name),
    confirmLabel: t('Discard changes'),
    danger: true
  });

  // --- Steps ---
  const editSteps = useCallback((change, group) => edit((d) => ({ steps: change(d.steps) }), group), [edit]);

  const editStep = useCallback((index, fields, group) => {
    editSteps((steps) => steps.map((s, i) => {
      if (i !== index) return s;
      const next = fields.action ? normalizeStep({ ...s, ...fields }) : { ...s, ...fields };
      if (needsKey(next) && next.key === '') next.key = '1';
      return next;
    }), group);
  }, [editSteps]);

  const removeStep = useCallback((index) => {
    setCapturingIdx(null);
    editSteps((steps) => steps.filter((_, i) => i !== index));
  }, [editSteps]);

  const duplicateStep = useCallback((index) => {
    editSteps((steps) => [...steps.slice(0, index + 1), { ...steps[index], id: newId('step') }, ...steps.slice(index + 1)]);
  }, [editSteps]);

  const addSteps = (newSteps) => {
    scrollToEndRef.current = true;
    editSteps((steps) => [...steps, ...withNewIds(newSteps)]);
  };

  const addStep = (kind) => addSteps([normalizeStep(NEW_STEPS[kind])]);

  // --- Choosing a spot on the screen ---
  const pickSpot = useCallback((id) => {
    setPicking((now) => (now?.id === id ? null : { id, left: PICK_SECONDS }));
  }, []);
  useEffect(() => {
    if (!picking) return undefined;
    const timer = setTimeout(async () => {
      if (picking.left > 1) {
        setPicking({ ...picking, left: picking.left - 1 });
        return;
      }
      setPicking(null);
      const answer = await window.electronAPI.flow.cursor();
      if (!answer.ok) {
        toast('error', answer.error);
        return;
      }
      const { x, y } = answer.result;
      editSteps((steps) => steps.map((s) => (s.id === picking.id ? { ...s, x, y } : s)));
      toast('success', t('Spot chosen: {0}, {1}.', x, y));
    }, 1000);
    return () => clearTimeout(timer);
  }, [picking, editSteps]);

  useEffect(() => {
    if (!scrollToEndRef.current || !listRef.current) return;
    scrollToEndRef.current = false;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [draft.steps.length]);

  // --- Drag and drop ---
  const endDrag = useCallback(() => {
    setDraggedIdx(null);
    setDropIdx(null);
  }, []);
  const startDrag = useCallback((e, index) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
    setDraggedIdx(index);
  }, []);
  const dragOver = useCallback((e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropIdx(index);
  }, []);
  const drop = useCallback((e, index) => {
    e.preventDefault();
    if (draggedIdx !== null && draggedIdx !== index) {
      editSteps((steps) => {
        const next = [...steps];
        const [moved] = next.splice(draggedIdx, 1);
        next.splice(index, 0, moved);
        return next;
      });
    }
    endDrag();
  }, [draggedIdx, editSteps, endDrag]);

  // --- Capturing keys ---
  // Global hotkeys are switched off meanwhile, otherwise pressing F6 would start a macro
  // instead of being recorded. That is only safe while nothing is running.
  useEffect(() => {
    if (!isCapturing) return undefined;
    suspendGlobalShortcuts(true);
    return () => suspendGlobalShortcuts(false);
  }, [isCapturing]);

  useEffect(() => {
    if (isVisible && !isRunning) return;
    setCapturingIdx(null);
    setPickerIdx(null);
    setPicking(null);
    setRecorder((mode) => (mode === 'recording' ? 'review' : mode));
  }, [isVisible, isRunning]);

  const canCapture = () => {
    if (!isRunning) return true;
    toast('warning', t('Stop the running macro before recording keys.'));
    return false;
  };
  const startCapture = useCallback((index) => {
    if (index === null || canCapture()) setCapturingIdx(index);
  }, [isRunning]);
  const openPicker = useCallback((index) => {
    if (!canCapture()) return;
    setCapturingIdx(null);
    setPickerIdx(index);
  }, [isRunning]);

  useEffect(() => {
    if (capturingIdx === null) return undefined;
    const onKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const key = resolveKeyFromEvent(e);
      if (!key.code) {
        toast('warning', t('That key cannot be sent.'));
        return;
      }
      editStep(capturingIdx, { key: key.id });
      setCapturingIdx(null);
    };
    const onBlur = () => setCapturingIdx(null);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('blur', onBlur);
    };
  }, [capturingIdx, editStep]);

  useEffect(() => {
    if (recorder !== 'recording') return undefined;
    const record = (type) => (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        if (type === 'down') setRecorder('review');
        return;
      }
      if (e.repeat) return;
      const key = resolveKeyFromEvent(e);
      if (!key.code) return;
      const t = e.timeStamp;
      setEvents((prev) => [...prev, { type, key: key.id, label: key.label, t }]);
    };
    const onDown = record('down');
    const onUp = record('up');
    // Key releases are not seen in other windows, so a recording cannot continue there
    const onBlur = () => setRecorder('review');
    window.addEventListener('keydown', onDown, { capture: true });
    window.addEventListener('keyup', onUp, { capture: true });
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown, { capture: true });
      window.removeEventListener('keyup', onUp, { capture: true });
      window.removeEventListener('blur', onBlur);
    };
  }, [recorder]);

  const startRecording = () => {
    if (!canCapture()) return;
    document.activeElement?.blur?.();
    setCapturingIdx(null);
    setShowTextPanel(false);
    setEvents([]);
    setRecorder('recording');
  };
  const closeRecorder = () => {
    setEvents([]);
    setRecorder('off');
  };
  const insertRecorded = () => {
    if (append) addSteps(recordedSteps);
    else editSteps(() => withNewIds(recordedSteps));
    closeRecorder();
  };

  // --- Keyboard shortcuts. Uses physical keys, so they also work with a Thai layout. ---
  const shortcutsRef = useRef();
  shortcutsRef.current = (e) => {
    if (!isVisible || isCapturing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.code === 'KeyS') {
      e.preventDefault();
      if (!isLocked) save();
      return;
    }
    const isTyping = ['INPUT', 'TEXTAREA'].includes(e.target?.tagName);
    if (isLocked || isTyping) return;
    if (e.code === 'KeyZ' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) {
      e.preventDefault();
      redo();
    }
  };
  useEffect(() => {
    const onKeyDown = (e) => shortcutsRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // --- Profile buttons ---
  const switchProfile = async (id) => {
    if (id !== draft.id && await confirmLosingEdits()) onSelectProfile(id);
  };
  const discard = async () => {
    if (await askConfirm({
      title: t('Discard changes'),
      message: t('Go back to the last saved version of "{0}"?', draft.name),
      confirmLabel: t('Discard changes'),
      danger: true
    })) edit(savedProfile);
  };
  const remove = async () => {
    if (await askConfirm({
      title: t('Delete macro'),
      message: t('Delete "{0}"? This cannot be undone.', savedProfile.name),
      confirmLabel: t('Delete'),
      danger: true
    })) onDeleteProfile(draft.id);
  };
  const importRef = useRef(null);
  const importFile = async () => {
    const input = importRef.current;
    const file = input.files[0];
    const text = file ? await file.text().catch(() => '') : '';
    input.value = ''; // so choosing the same file again works
    if (file) onImportProfile(text);
  };

  const rail = useMemo(() => heldRail(draft.steps), [draft.steps]);
  const notices = [
    // An empty macro is a normal starting point, not something to warn about here
    ...(draft.steps.length ? problems.errors : []).map((text) => ({ type: 'error', text })),
    ...problems.warnings.map((text) => ({ type: 'warning', text }))
  ];

  return (
    <div className="page editor">
      <div className="editor-head">
        <select id="select-active-profile-dropdown" value={draft.id} onChange={(e) => switchProfile(e.target.value)} aria-label={t('Macro to edit')} title={t('Macro to edit')}>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>{p.name}{p.id === targetProfileId ? ` ${t('(selected to run)')}` : ''}</option>
          ))}
        </select>
        {isLocked
          ? <span id="badge-locked-status" className="badge bad">{t('Running')}</span>
          : isDirty
            ? <span id="badge-unsaved-status" className="badge warn">{t('Not saved')}</span>
            : <span id="badge-saved-status" className="badge">{t('Saved')}</span>}
        <button id="btn-discard-profile" type="button" className="btn quiet" onClick={discard} disabled={isLocked || !isDirty} title={t('Go back to the saved version')}>{t('Discard')}</button>
        <button id="btn-save-profile" type="button" className={`btn ${isDirty && isTarget ? 'primary' : ''}`} onClick={save} disabled={isLocked || !isDirty} title={t('Save (Ctrl+S)')}>{t('Save')}</button>
        {isTarget
          ? <span id="badge-armed-target" hidden />
          : <button id="btn-use-as-target" type="button" className="btn primary" onClick={saveAndUse} title={t('Save this macro and make it the one that Start and the hotkey run')}>{t('Use this macro')}</button>}
        <button id="btn-create-profile" type="button" className="btn icon" onClick={async () => { if (await confirmLosingEdits()) onCreateProfile(); }} aria-label={t('New macro')} title={t('New macro')}><Plus size={15} /></button>
        <Menu id="btn-macro-menu" label={t('More actions')}>
          <button id="btn-duplicate-current-profile" type="button" onClick={async () => { if (await confirmLosingEdits()) onDuplicateProfile(draft.id); }}><Copy size={14} /> {t('Duplicate')}</button>
          <button id="btn-export-profile-json" type="button" onClick={() => onExportProfile(draftRef.current)}><Download size={14} /> {t('Save to a file')}</button>
          <button id="btn-import-profile-json" type="button" onClick={() => importRef.current.click()}><Upload size={14} /> {t('Add from a file')}</button>
          <hr />
          <button id="btn-delete-current-profile" type="button" className="danger" onClick={remove} disabled={profiles.length <= 1 || isLocked}><Trash2 size={14} /> {t('Delete')}</button>
        </Menu>
        <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={importFile} />
      </div>

      {isLocked && <div className="notice error"><Lock size={14} /> <span>{t('This macro is running. Stop it to make changes.')}</span></div>}

      <fieldset className="panel props" disabled={isLocked}>
        <label className="field" style={{ flex: '1 1 150px' }}>
          <span>{t('Name')}</span>
          <input id="input-profile-name" type="text" maxLength={60} value={draft.name} onChange={(e) => edit({ name: e.target.value }, 'name')} />
        </label>
        <div className="field">
          <span>{t('Repeat')}</span>
          <div className="field-inline">
            <Segmented id="select-loop-mode" label={t('Repeat')} value={draft.loopMode} options={LOOP_OPTIONS.map(([mode, label]) => [mode, t(label)])} onChange={(loopMode) => edit({ loopMode })} />
            {draft.loopMode === 'count' && (
              <NumberField id="input-target-loops" min={1} max={MAX_LOOPS} value={draft.targetLoops} onCommit={(targetLoops) => edit({ targetLoops }, 'loops')} style={{ width: 66 }} aria-label={t('How many times')} title={t('How many times')} />
            )}
          </div>
        </div>
        <label className="field">
          <span>{t('Rest 1 to 3 s after')}</span>
          <span className="field-inline">
            <NumberField id="input-micro-pause" min={0} max={MAX_REST_INTERVAL} value={draft.microPauseInterval} onCommit={(microPauseInterval) => edit({ microPauseInterval }, 'rest')} style={{ width: 58 }} title={t('0 = never')} /> {t('loops')}
          </span>
        </label>
      </fieldset>

      {notices.length > 0 && (
        <div id="macro-problems" className="notices">
          {notices.slice(0, MAX_PROBLEMS_SHOWN).map((n) => (
            <div key={n.text} className={`notice ${n.type}`}><AlertTriangle size={14} /> <span>{n.text}</span></div>
          ))}
          {notices.length > MAX_PROBLEMS_SHOWN && <span className="small muted">{t('and {0} more', notices.length - MAX_PROBLEMS_SHOWN)}</span>}
        </div>
      )}

      <section className="panel steps">
        <fieldset className="steps-tools" disabled={isLocked}>
          <button id="btn-record-keystrokes" type="button" className="btn primary" onClick={startRecording} disabled={recorder === 'recording'}>
            <i className="rec-dot" style={{ animation: 'none', background: 'currentColor' }} /> {t('Record keys')}
          </button>
          <button id="btn-text-to-steps" type="button" className="btn" onClick={() => setShowTextPanel((v) => !v)} disabled={recorder === 'recording'} title={t('Turn text into key presses')}><Type size={13} /> {t('Type text')}</button>
          <button id="btn-add-step-tap" type="button" className="btn" onClick={() => addStep('TAP')} title={t('Add one key press')}><Plus size={13} /> {t('Key')}</button>
          <button id="btn-add-step-delay" type="button" className="btn" onClick={() => addStep('DELAY')} title={t('Add a wait')}><Plus size={13} /> {t('Wait')}</button>
          {window.electronAPI?.flow && (
            <Menu id="btn-add-mouse" label={t('Add a click, a scroll or a mouse movement')} text={<><Plus size={13} /> {t('Mouse')} <ChevronDown size={12} /></>}>
              <button type="button" data-add="MOUSE_LEFT" onClick={() => addStep('MOUSE_LEFT')}><MousePointerClick size={14} /> {t('Left click')}</button>
              <button type="button" data-add="MOUSE_RIGHT" onClick={() => addStep('MOUSE_RIGHT')}><MousePointerClick size={14} /> {t('Right click')}</button>
              <button type="button" data-add="MOUSE_MIDDLE" onClick={() => addStep('MOUSE_MIDDLE')}><MousePointerClick size={14} /> {t('Middle click')}</button>
              <button type="button" data-add="SCROLL" onClick={() => addStep('SCROLL')}><Mouse size={14} /> {t('Scroll the wheel')}</button>
              <button type="button" data-add="MOVE" onClick={() => addStep('MOVE')}><Crosshair size={14} /> {t('Go to a spot on the screen')}</button>
            </Menu>
          )}
          <span className="spacer" />
          <button id="btn-undo" type="button" className="btn quiet icon" onClick={undo} disabled={!canUndo} title={t('Undo (Ctrl+Z)')} aria-label={t('Undo')}><Undo2 size={15} /></button>
          <button id="btn-redo" type="button" className="btn quiet icon" onClick={redo} disabled={!canRedo} title={t('Redo (Ctrl+Y)')} aria-label={t('Redo')}><Redo2 size={15} /></button>
          <button id="btn-clear-steps" type="button" className="btn quiet icon" onClick={() => editSteps(() => [])} disabled={draft.steps.length === 0} title={t('Remove all steps (can be undone)')} aria-label={t('Remove all steps')}><Eraser size={15} /></button>
        </fieldset>

        {recorder !== 'off' && !isLocked && (
          <RecorderPanel
            isRecording={recorder === 'recording'}
            steps={recordedSteps}
            jitter={jitter}
            setJitter={setJitter}
            append={append}
            setAppend={setAppend}
            onInsert={insertRecorded}
            onCancel={closeRecorder}
            onStop={() => setRecorder('review')}
            onAgain={startRecording}
          />
        )}
        {showTextPanel && !isLocked && (
          <TextPanel onInsert={(steps) => { addSteps(steps); setShowTextPanel(false); }} onClose={() => setShowTextPanel(false)} />
        )}

        <div ref={listRef} className={`step-list ${isLocked ? 'locked' : ''}`} inert={isLocked}>
          <div className="step-grid step-header">
            <span /><span>{t('Action')}</span><span>{t('Key or mouse')}</span><span>{t('Time, ms')}</span><span>{t('± ms')}</span><span>{t('Note')}</span><span />
          </div>
          {draft.steps.length === 0 ? (
            <div className="step-list-empty"><strong>{t('No steps yet')}</strong>{t('Record your keys, or add keys and mouse steps one at a time.')}</div>
          ) : draft.steps.map((step, index) => (
            <StepRow
              key={step.id}
              step={step}
              index={index}
              rail={rail[index]}
              countdown={picking?.id === step.id ? picking.left : 0}
              onPickSpot={pickSpot}
              isCapturing={capturingIdx === index}
              isDragged={draggedIdx === index}
              isDropTarget={draggedIdx !== null && dropIdx === index && draggedIdx !== index}
              onEdit={editStep}
              onRemove={removeStep}
              onDuplicate={duplicateStep}
              onCapture={startCapture}
              onOpenPicker={openPicker}
              onDragStart={startDrag}
              onDragOver={dragOver}
              onDrop={drop}
              onDragEnd={endDrag}
            />
          ))}
        </div>
        <div className="steps-foot num">
          <span id="step-count">{t('Steps:')} {draft.steps.length}</span>
          <span id="macro-loop-time" title={t('Estimated')}>{draft.steps.length ? t('One loop: about {0}', formatDuration(estimateLoopMs(draft))) : ''}</span>
          {isLiveMacro
            ? <span id="macro-live" style={{ marginLeft: 'auto' }} title={t('The board only stores keys. Keep this app open while the macro runs.')}>{t('With mouse steps: played by this app')}</span>
            : <span id="macro-size" className={problems.bytes < limits.rx ? '' : 'over'} style={{ marginLeft: 'auto' }} title={t('Space this macro uses on the board')}>{problems.bytes} {t('of')} {limits.rx} {t('bytes')}</span>}
        </div>
      </section>

      <KeyPicker
        isOpen={pickerIdx !== null}
        onClose={() => setPickerIdx(null)}
        withMouse={!!window.electronAPI?.flow}
        currentKey={pickerIdx !== null ? resolveKey(draft.steps[pickerIdx]?.key).id : null}
        onSelectKey={(key) => editStep(pickerIdx, { key })}
      />
    </div>
  );
}
