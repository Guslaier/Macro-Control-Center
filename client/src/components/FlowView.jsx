import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Copy, Download, Eye, Lock, Plus, Redo2, Trash2, Undo2, Upload } from 'lucide-react';
import { MAX_LOOPS } from '../services/macroModel.js';
import { resolveKey } from '../services/keyCatalog.js';
import {
  MAX_BLOCKS, MAX_CONDITIONS, MAX_FUNCTIONS, MAX_MINUTES, addFunction, anchorOf, callCounts, conditionsFromPictures, countBlocks, createBlock, duplicateBlock, findBlock,
  freeName, insertBlocks, isValueCondition, loopNumbers, moveBlock, normalizeCondition, notesOf, removeBlock, removeFunction, updateBlock, updateFunction, valueNames
} from '../services/flowModel.js';
import { modeOf, recordSetting } from '../services/flowControl.js';
import { INPUT_MODES, modeInfo } from '../services/inputMode.js';
import { askConfirm, toast } from '../services/uiBus.js';
import { FlowList } from './FlowBlock';
import { FlowFunctions } from './FlowFunctions';
import { FlowLog } from './FlowLog';
import { FlowValues } from './FlowValues';
import { Recordings } from './Recordings';
import { RunHistory } from './RunHistory';
import { KeyPicker } from './KeyPicker';
import { NumberField } from './NumberField';
import { Menu, Segmented } from './ui';
import { WindowPicker } from './WindowPicker';
import { t, useLanguage } from '../services/language.js';

const LOOP_OPTIONS = [['once', 'Once'], ['count', 'Number of times'], ['infinite', 'Until stopped']];
const KEEP_OPTIONS = [['last', 'when something goes wrong'], ['all', 'of the whole run'], ['none', 'never']];
const DEFAULT_WAIT_MS = 10000;
const api = typeof window !== 'undefined' ? window.electronAPI?.flow : undefined;

/** Builds flows and tries them out. Which one Start runs is chosen here or on the Run page. */
export function FlowView({ store, profiles, connection, state, lines, problems, isChosen, runFlowId, onUse, onTry, onDelete, onExport, onImport }) {
  const { flow, flows, edit } = store;
  const [openPalette, setOpenPalette] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [dropAt, setDropAt] = useState(null);
  const [keyChoice, setKeyChoice] = useState(null); // { key, withMouse, onSelect } while the list of keys is open
  const [keeps, setKeeps] = useState(recordSetting.get);
  const [isPicking, setIsPicking] = useState(false);
  const [windowError, setWindowError] = useState('');
  const importRef = useRef(null);
  const isLocked = state.isActive;
  const isOwnRun = state.flowId === flow.id; // running now, or the last one that ran
  const mode = modeOf(flow);
  const isMuMu = mode === 'mumu';
  const language = useLanguage();

  // Says right away when flows are not possible in this program
  useEffect(() => {
    let isCurrent = true;
    setWindowError('');
    if (flow.process && api && !isMuMu) {
      api.front({ process: flow.process, mode }).then((a) => { if (isCurrent && !a.ok && a.code === 'BLOCKED') setWindowError(a.error); });
    }
    return () => { isCurrent = false; };
  }, [flow.process, isMuMu]);

  // --- Picking on the screen ---
  const pick = async (command, query) => {
    if (!flow.process && !isMuMu) {
      toast('warning', t('Choose the window this flow is for first.'));
      return null;
    }
    if (isPicking) return null;
    setIsPicking(true);
    const answer = await api[command]({ process: flow.process, mode, ...query });
    setIsPicking(false);
    if (!answer.ok) toast('error', answer.error);
    return answer.ok ? answer.result : null;
  };
  const capture = async (max, anchor) => (await pick('capture', { max, anchor })) || { pictures: [], anchorAt: null };

  const editConditions = (blockId, change, group) => edit((f) => {
    const { block } = findBlock(f, blockId);
    return updateBlock(f, blockId, { conditions: change(block.conditions) });
  }, group);

  const newValueCondition = () => {
    const [name] = valueNames(flow);
    return { formula: name ? `${name} < 50` : '' };
  };

  const add = async (type, at) => {
    if (countBlocks(flow) >= MAX_BLOCKS) {
      toast('error', t('A flow can have {0} blocks at most.', MAX_BLOCKS));
      return;
    }
    let block;
    if (['if', 'wait-for', 'wait-gone'].includes(type)) {
      const isGone = type === 'wait-gone';
      const { pictures } = await capture(isGone ? 1 : 2);
      if (pictures.length === 0) return;
      const conditions = conditionsFromPictures(pictures).map((c) => ({ ...c, not: isGone }));
      block = createBlock('IF', { conditions, waitMs: type === 'if' ? 0 : DEFAULT_WAIT_MS });
    } else if (type === 'case-picture') {
      const { pictures } = await capture(2);
      if (pictures.length === 0) return;
      block = createBlock('CASE', { conditions: conditionsFromPictures(pictures) });
    } else if (type === 'if-value' || type === 'case-value') {
      block = createBlock(type === 'if-value' ? 'IF' : 'CASE', { conditions: [newValueCondition()] });
    } else if (type === 'SET') {
      const name = freeName(flow, 'count');
      block = createBlock('SET', { name, formula: `${name} + 1` });
    } else if (type === 'NOTIFY') {
      block = createBlock('NOTIFY', { text: t('Please have a look.') });
    } else if (type === 'CALL') {
      // The first one does not have to be made somewhere else before
      setOpenPalette(null);
      edit((f) => {
        const made = f.functions.length ? { flow: f, fn: f.functions[0] } : addFunction(f);
        return insertBlocks(made.flow, [createBlock('CALL', { functionId: made.fn.id })], at);
      });
      return;
    } else {
      block = createBlock(type, type === 'MACRO' ? { macroId: profiles.find((p) => p.steps.length)?.id || '' } : {});
    }
    setOpenPalette(null);
    edit((f) => insertBlocks(f, [block], at));
  };

  const loops = useMemo(() => ({ loopNumbers: loopNumbers(flow), notes: notesOf(flow) }), [flow, language]);
  const problemsShown = problems.filter((p) => p.blockId === null);
  const sameSpot = (a, b) => a && a.parentId === b.parentId && a.branch === b.branch && a.index === b.index;

  const ctx = {
    flow,
    ...loops,
    profiles,
    problems,
    openPalette,
    setOpenPalette,
    currentId: isLocked && isOwnRun ? state.blockId : null,
    dragId,
    add,
    edit: (id, fields, group) => edit((f) => updateBlock(f, id, fields), group),
    remove: (id) => edit((f) => removeBlock(f, id)),
    switchOff: (block) => edit((f) => updateBlock(f, block.id, { off: !block.off })),
    setRepeat: (block, how) => ctx.edit(block.id, {
      forever: how === 'forever',
      until: how === 'until',
      ...(how === 'until' && !block.conditions ? { conditions: [normalizeCondition(newValueCondition())], match: 'all', area: null, sure: 1 } : {})
    }),
    chooseFunction: (id, functionId) => {
      if (functionId !== '+') return ctx.edit(id, { functionId });
      if (flow.functions.length >= MAX_FUNCTIONS) return toast('error', t('A flow can have {0} functions at most.', MAX_FUNCTIONS));
      return edit((f) => {
        const made = addFunction(f);
        return updateBlock(made.flow, id, { functionId: made.fn.id });
      });
    },
    duplicate: (id) => edit((f) => duplicateBlock(f, id)),
    pickKey: setKeyChoice,
    addValueCondition: (block) => editConditions(block.id, (list) => [...list, normalizeCondition(newValueCondition())].slice(0, MAX_CONDITIONS)),
    pickPoint: async (apply) => {
      const point = await pick('pickPoint');
      if (point) apply(point);
    },

    // --- Pictures ---
    editCondition: (blockId, id, fields, group) => editConditions(blockId, (list) => list.map((c) => (c.id === id ? { ...c, ...fields } : c)), group),
    removeCondition: (blockId, id) => editConditions(blockId, (list) => list.filter((c) => c.id !== id)),
    addPictures: async (block) => {
      const anchor = anchorOf(block);
      const { pictures, anchorAt } = await capture(block.conditions.length ? 1 : 2, anchor && { looks: anchor.looks, min: anchor.min, color: anchor.color });
      if (pictures.length === 0) return;
      // Tied to the first picture when that one was visible in the same capture
      const added = block.conditions.length && !anchorAt
        ? pictures.map((p) => normalizeCondition({ looks: [p] }))
        : conditionsFromPictures(pictures, anchorAt && { id: anchor.id, ...anchorAt });
      editConditions(block.id, (list) => [...list, ...added].slice(0, MAX_CONDITIONS));
    },
    addLook: async (block, condition) => {
      const { pictures: [picture] } = await capture(1);
      if (picture) editConditions(block.id, (list) => list.map((c) => (c.id === condition.id ? normalizeCondition({ ...c, looks: [...c.looks, picture] }) : c)));
    },
    pickArea: async (block) => {
      const area = await pick('pickArea');
      if (area) edit((f) => updateBlock(f, block.id, { area }));
    },
    test: async (block) => {
      const result = await pick('test', ctx.queryOf(block));
      if (!result?.chosen.length) return;
      const pictures = block.conditions.filter((c) => !isValueCondition(c));
      editConditions(block.id, (list) => list.map((c) => {
        const looks = result.chosen.filter((x) => pictures[x.index]?.id === c.id).map((x) => x.picture);
        return looks.length ? normalizeCondition({ ...c, looks: [...looks, ...c.looks] }) : c;
      }));
      toast('success', t('Remembered. That look counts from now on too.'));
    },
    queryOf: null,

    // --- Moving blocks ---
    isDropAt: (at) => dragId !== null && sameSpot(dropAt, at),
    dragStart: (e, id) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
      setDragId(id);
    },
    dragEnd: () => {
      setDragId(null);
      setDropAt(null);
    },
    dragOver: (e, at) => {
      if (!dragId) return;
      e.preventDefault();
      if (!sameSpot(dropAt, at)) setDropAt(at);
    },
    drop: (e, at) => {
      e.preventDefault();
      if (dragId) edit((f) => moveBlock(f, dragId, at));
      setDragId(null);
      setDropAt(null);
    },
    moveByKey: (e, id, at) => {
      const step = e.altKey && { ArrowUp: -1, ArrowDown: 2 }[e.key];
      if (!step) return;
      e.preventDefault();
      if (at.index + step >= 0) edit((f) => moveBlock(f, id, { ...at, index: at.index + step }));
    }
  };
  ctx.queryOf = (block) => ({
    match: block.match,
    area: block.area,
    rules: store.toRules(block)
  });

  // --- Ctrl+Z and Ctrl+Y, by physical key so a Thai layout works too ---
  const keysRef = useRef();
  keysRef.current = (e) => {
    if (isLocked || !(e.ctrlKey || e.metaKey) || e.altKey || ['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
    const isRedo = e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey);
    if (!isRedo && e.code !== 'KeyZ') return;
    e.preventDefault();
    if (isRedo) store.redo();
    else store.undo();
  };
  useEffect(() => {
    const onKeyDown = (e) => keysRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const remove = async () => {
    if (await askConfirm({ title: t('Delete flow'), message: t('Delete "{0}"? This cannot be undone.', flow.name), confirmLabel: t('Delete'), danger: true })) onDelete(flow);
  };
  const importFile = async () => {
    const input = importRef.current;
    const file = input.files[0];
    const text = file ? await file.text().catch(() => '') : '';
    input.value = ''; // so choosing the same file again works
    if (file) onImport(text);
  };

  const needsFirmware = mode === 'board' && connection.mode === 'board' && connection.isReady && !connection.limits.live;
  const notices = useMemo(() => [...(windowError ? [windowError] : []), ...problemsShown.map((p) => p.text)], [windowError, problems]);

  if (!api) return <div className="page"><div className="notice"><AlertTriangle size={14} /> <span>{t('Flows need the desktop app, because a web page cannot see other windows.')}</span></div></div>;

  return (
    <div className="page flow-page">
      <div className="editor-head">
        <select id="select-flow" value={flow.id} onChange={(e) => store.select(e.target.value)} aria-label={t('Flow to edit')} title={t('Flow to edit')}>
          {flows.map((f) => <option key={f.id} value={f.id}>{f.name}{f.id === runFlowId ? ` ${t('(selected to run)')}` : ''}</option>)}
        </select>
        <span className="badge">{isLocked && isOwnRun ? t('Running') : t('Saves by itself')}</span>
        <button id="btn-flow-undo" type="button" className="btn quiet icon" onClick={store.undo} disabled={isLocked || !store.canUndo} title={t('Undo (Ctrl+Z)')} aria-label={t('Undo')}><Undo2 size={15} /></button>
        <button id="btn-flow-redo" type="button" className="btn quiet icon" onClick={store.redo} disabled={isLocked || !store.canRedo} title={t('Redo (Ctrl+Y)')} aria-label={t('Redo')}><Redo2 size={15} /></button>
        {!isChosen && <button id="btn-flow-use" type="button" className="btn primary" onClick={() => onUse(flow)} title={t('Make this flow the one that Start and the hotkey run')}>{t('Use this flow')}</button>}
        <button id="btn-flow-new" type="button" className="btn icon" onClick={store.create} disabled={isLocked} aria-label={t('New flow')} title={t('New flow')}><Plus size={15} /></button>
        <Menu id="btn-flow-menu" label={t('More actions')}>
          <button type="button" onClick={store.duplicate} disabled={isLocked}><Copy size={14} /> {t('Duplicate')}</button>
          <button id="btn-flow-export" type="button" onClick={() => onExport(flow)}><Download size={14} /> {t('Save to a file')}</button>
          <button type="button" onClick={() => importRef.current.click()} disabled={isLocked}><Upload size={14} /> {t('Add from a file')}</button>
          <hr />
          <button id="btn-flow-delete" type="button" className="danger" onClick={remove} disabled={isLocked}><Trash2 size={14} /> {t('Delete')}</button>
        </Menu>
        <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={importFile} />
      </div>

      {isLocked && !isOwnRun && <div className="notice"><Lock size={14} /> <span>{t('"{0}" is running. Stop it to make changes.', state.name)}</span></div>}

      {needsFirmware && (
        <div id="flow-firmware" className="notice"><AlertTriangle size={14} /> <span>{t('This board has firmware')} {connection.limits.fw || '2.0'}{t('. It needs 2.2.0 to move the mouse. Until then you can build flows and try them without clicking.')}</span></div>
      )}

      <fieldset className="panel props" disabled={isLocked}>
        <label className="field" style={{ flex: '1 1 130px' }}>
          <span>{t('Name')}</span>
          <input id="input-flow-name" type="text" maxLength={60} value={flow.name} onChange={(e) => edit({ name: e.target.value }, 'name')} />
        </label>
        <div className="field" style={{ flex: '1.4 1 190px', minWidth: 0 }}>
          <span>{isMuMu ? t('Works in') : t('Works in this window only')}</span>
          <span className="field-inline">
            {isMuMu
              ? <strong id="flow-in-mumu" title={t('The mode is chosen in Settings')}>{t('The MuMu player')}</strong>
              : <WindowPicker id="select-flow-window" target={{ process: flow.process }} disabled={isLocked} onChoose={(process) => edit({ process })} label={t('Window the flow is for')} />}
          </span>
        </div>
        <label className="field" style={{ flex: '1 1 150px' }}>
          <span>{t('What presses the keys')}</span>
          <select id="select-flow-mode" value={flow.mode} onChange={(e) => edit({ mode: e.target.value })} title={t(modeInfo(mode).help)}>
            <option value="">{t('As in Settings ({0})', t(modeInfo(connection.settingsMode).short))}</option>
            {INPUT_MODES.map((m) => <option key={m.id} value={m.id}>{t(m.name)}</option>)}
          </select>
        </label>
        <div className="field">
          <span>{t('Run the whole flow')}</span>
          <div className="field-inline">
            <Segmented id="select-flow-loop" label={t('Run the whole flow')} value={flow.loopMode} options={LOOP_OPTIONS.map(([mode, label]) => [mode, t(label)])} onChange={(loopMode) => edit({ loopMode })} />
            {flow.loopMode === 'count' && <NumberField min={1} max={MAX_LOOPS} value={flow.targetLoops} onCommit={(targetLoops) => edit({ targetLoops }, 'loops')} style={{ width: 62 }} aria-label={t('How many times')} />}
          </div>
        </div>
        <label className="field">
          <span>{t('Always stops after')}</span>
          <span className="field-inline"><NumberField id="input-flow-minutes" min={1} max={MAX_MINUTES} value={flow.maxMinutes} onCommit={(maxMinutes) => edit({ maxMinutes }, 'minutes')} style={{ width: 58 }} /> {t('min')}</span>
        </label>
      </fieldset>

      {notices.length > 0 && flow.blocks.length > 0 && (
        <div className="notices">{notices.map((text) => <div key={text} className="notice error"><AlertTriangle size={14} /> <span>{text}</span></div>)}</div>
      )}

      <FlowValues flow={flow} mode={mode} edit={edit} pick={pick} isLocked={isLocked || isPicking} state={isOwnRun && state.isActive ? state : null} />

      <section className="panel flow-list" inert={isLocked || isPicking}>
        <div className="flow-tools">
          <h2>{t('Blocks')}</h2>
          <label className="check" title={t('Pictures and values of a run, to look at afterwards. They stay on this PC. "When something goes wrong" saves only the last 30 seconds: on an error, with the hotkey, or with the block "Save the last half minute".')}>{t('Keep pictures')}
            <select id="select-keep" value={keeps} onChange={(e) => { recordSetting.set(e.target.value); setKeeps(e.target.value); }} style={{ width: 196 }}>{KEEP_OPTIONS.map(([what, label]) => <option key={what} value={what}>{t(label)}</option>)}</select>
          </label>
          <button id="btn-flow-try" type="button" className="btn" onClick={() => onTry(flow)} disabled={isLocked} title={t('Looks for the pictures and writes down what it would do, but presses and clicks nothing')}><Eye size={14} /> {t('Try without clicking')}</button>
        </div>
        {flow.blocks.length === 0 && (
          <div className="step-list-empty">
            <strong>{t('No blocks yet')}</strong>
            {flow.process || isMuMu ? t('Start with "Wait for a picture" or "If a picture is there", then say what to do.') : t('Choose the window above first. Then add a picture to look for and what to do.')}
          </div>
        )}
        <FlowList blocks={flow.blocks} parentId={null} branch="blocks" ctx={ctx} addLabel={flow.blocks.length ? t('Add to the end of the flow') : t('Add')} />
      </section>

      <FlowFunctions
        functions={flow.functions}
        counts={callCounts(flow)}
        ctx={ctx}
        isLocked={isLocked || isPicking}
        onAdd={() => edit((f) => addFunction(f).flow)}
        onRename={(id, name) => edit((f) => updateFunction(f, id, { name }), `fn-${id}`)}
        onRemove={(id) => edit((f) => removeFunction(f, id))}
      />

      <FlowLog lines={isOwnRun ? lines : []} isActive={isLocked} />
      <RunHistory flow={flow} isRunning={isLocked} />
      <Recordings flow={flow} profiles={profiles} isRunning={isLocked} clips={isOwnRun ? state.clips : 0} />

      <KeyPicker
        isOpen={keyChoice !== null}
        withMouse={!!keyChoice?.withMouse}
        onClose={() => setKeyChoice(null)}
        currentKey={keyChoice ? resolveKey(keyChoice.key).id : null}
        onSelectKey={(key) => keyChoice.onSelect(key)}
      />
    </div>
  );
}
