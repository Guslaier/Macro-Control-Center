import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown, Bell, Calculator, Camera, Clock, Copy, CornerLeftUp, Crosshair, FunctionSquare, Gamepad2, Gauge, GripVertical, Keyboard, ListVideo, LogOut, MousePointer2, MousePointerClick, Move, OctagonX,
  Plus, Power, PowerOff, Repeat, ScanSearch, SkipForward, SlidersHorizontal, Split, Trash2, X
} from 'lucide-react';
import { MAX_JITTER_MS, MAX_LOOPS } from '../services/macroModel.js';
import {
  MAX_ALERT, MAX_CASES, MAX_CONDITIONS, MAX_LOOKS, MAX_MINUTES, MAX_OFFSET, MAX_RULES, MAX_SCROLL, MAX_SURE, MAX_WAIT_MS, RULE_KINDS, anchorOf, createRule, findBlock, findFunction, hasConditions, isCheck,
  isNearUsed, isNextOfFlow, isValueCondition, leavable, loopLeftBy, loopsAround, sensorNames, sourceOf, valueNames
} from '../services/flowModel.js';
import { ConditionField, FormulaField } from './FormulaField';
import { KeyCap } from './MacroSequence';
import { NumberField } from './NumberField';
import { Segmented } from './ui';
import { t, useLanguage } from '../services/language.js';

const ICONS = {
  IF: ScanSearch, REPEAT: Repeat, CLICK: MousePointerClick, MOVE: MousePointer2, DRAG: Move, SCROLL: ArrowUpDown,
  KEY: Keyboard, WAIT: Clock, MACRO: ListVideo, BREAK: LogOut, NEXT: SkipForward, CALL: FunctionSquare, STOP: OctagonX, SELECT: Split, CASE: ScanSearch, SET: Calculator, LIVE: Gamepad2, NOTIFY: Bell, CLIP: Camera
};
const NAMES = { SELECT: 'Wait for one of several', SET: 'Calculate', LIVE: 'Live control', BREAK: 'Leave', NEXT: 'Next round of', CALL: 'Function', CLICK: 'Click', MOVE: 'Move mouse', DRAG: 'Drag', SCROLL: 'Scroll', KEY: 'Key', WAIT: 'Wait', MACRO: 'Run macro', STOP: 'Stop the flow', NOTIFY: 'Alert me', CLIP: 'Save the last half minute' };

/** What "+ Add" offers. The ones about a picture start by capturing it. */
export const PALETTE = [
  ['Look', [
    ['if', 'If a picture is there', ScanSearch],
    ['if-value', 'If a value is…', Gauge],
    ['wait-for', 'Wait for a picture', ScanSearch],
    ['wait-gone', 'Wait until it is gone', ScanSearch],
    ['SELECT', 'Wait for one of several', Split]
  ]],
  ['Do', [
    ['CLICK', 'Click', MousePointerClick],
    ['KEY', 'Key', Keyboard],
    ['MACRO', 'Run macro', ListVideo],
    ['MOVE', 'Move mouse', MousePointer2],
    ['DRAG', 'Drag', Move],
    ['SCROLL', 'Scroll', ArrowUpDown],
    ['LIVE', 'Live control', Gamepad2],
    ['NOTIFY', 'Alert me', Bell],
    ['CLIP', 'Save the last half minute', Camera]
  ]],
  ['Order', [
    ['WAIT', 'Wait', Clock],
    ['SET', 'Calculate or count', Calculator],
    ['REPEAT', 'Loop (repeat)', Repeat],
    ['BREAK', 'Leave loop', LogOut],
    ['NEXT', 'Next round', SkipForward],
    ['CALL', 'Function', FunctionSquare],
    ['STOP', 'Stop the flow', OctagonX]
  ]]
];

const thumbs = new Map(); // picture id -> promise of a data URL

export function Thumb({ look, label }) {
  const [src, setSrc] = useState(null);
  const id = look?.id;
  useEffect(() => {
    let isCurrent = true;
    setSrc(null);
    if (!id) return undefined;
    if (!thumbs.has(id)) thumbs.set(id, window.electronAPI?.flow.picture(id).then((a) => (a.ok ? a.result : '')) ?? Promise.resolve(''));
    thumbs.get(id).then((url) => { if (isCurrent) setSrc(url); });
    return () => { isCurrent = false; };
  }, [id]);
  if (!id || src === '') return <span className="thumb missing">{t('No picture')}</span>;
  return <span className="thumb">{src && <img src={src} alt={label} title={`${label}, ${look.w} × ${look.h}`} />}</span>;
}

function PlaceEditor({ block, ctx }) {
  const { place } = block;
  const set = (fields, group) => ctx.edit(block.id, { place: { ...place, ...fields } }, group);
  const source = place.kind === 'found' ? sourceOf(ctx.flow, block.id) : null;
  return (
    <>
      <select data-field="place" value={place.kind} onChange={(e) => set({ kind: e.target.value })} aria-label={t('Where')} style={{ width: 128 }}>
        <option value="found">{t('the found picture')}</option>
        <option value="point">{t('a fixed spot')}</option>
        <option value="here">{t('where the mouse is')}</option>
      </select>
      {source && <Thumb look={anchorOf(source).looks[0]} label={t('The found picture')} />}
      {place.kind === 'found' && (
        <span className="field-inline" title={t('Distance from the middle of the picture, in pixels')}>
          {t('shift')} <NumberField min={-MAX_OFFSET} max={MAX_OFFSET} value={place.dx} onCommit={(dx) => set({ dx }, `dx-${block.id}`)} aria-label={t('Pixels to the right')} style={{ width: 48 }} />
          <NumberField min={-MAX_OFFSET} max={MAX_OFFSET} value={place.dy} onCommit={(dy) => set({ dy }, `dy-${block.id}`)} aria-label={t('Pixels down')} style={{ width: 48 }} /> {t('px')}
        </span>
      )}
      {place.kind === 'point' && <PointButton point={place.point} onPick={() => ctx.pickPoint((point) => set({ point }))} />}
    </>
  );
}

const PointButton = ({ point, onPick }) => (
  <button type="button" className="btn" data-action="pick-point" onClick={onPick}>
    <Crosshair size={13} /> {point ? `${Math.round(point.x * 100)}%, ${Math.round(point.y * 100)}%` : t('Choose spot')}
  </button>
);

const ClickKind = ({ block, ctx }) => (
  <select data-field="button" value={block.double ? 'double' : block.button} onChange={(e) => ctx.edit(block.id, e.target.value === 'double' ? { button: 'left', double: true } : { button: e.target.value, double: false })} aria-label={t('Kind of click')} style={{ width: 70 }}>
    <option value="left">{t('Left')}</option>
    {block.action === 'CLICK' && <option value="double">{t('Double')}</option>}
    <option value="right">{t('Right')}</option>
    <option value="middle">{t('Middle')}</option>
  </select>
);

/** Which loop is meant, the one it is in first. A function around it counts too when it can be left. */
function LoopChoice({ block, ctx, loops }) {
  const nameOf = (loop) => (loop.type === 'REPEAT' ? t('Loop {0}', ctx.loopNumbers.get(loop.id)) : t('Function "{0}"', loop.name));
  if (loops.length === 0) return <strong className="flow-title">{isNextOfFlow(ctx.flow, block) && block.type === 'NEXT' ? t('the whole flow') : t('a loop')}</strong>;
  if (loops.length === 1) return <strong className="flow-title loop-name">{nameOf(loops[0])}</strong>;
  return (
    <select data-field="loop" className="loop-name" style={{ width: 150 }} value={Math.min(block.levels, loops.length)} onChange={(e) => ctx.edit(block.id, { levels: Number(e.target.value) })} aria-label={t('Loop to leave')}>
      {loops.map((loop, i) => <option key={loop.id} value={i + 1}>{i === 0 ? t('{0} (the one it is in)', nameOf(loop)) : nameOf(loop)}</option>)}
    </select>
  );
}

const EDITORS = {
  REPEAT: ({ block, ctx }) => (
    <>
      <Segmented label={t('How often')} value={block.until ? 'until' : block.forever ? 'forever' : 'count'} options={[['count', t('Times')], ['until', t('Until…')], ['forever', t('Without end')]]} onChange={(how) => ctx.setRepeat(block, how)} />
      {!block.forever && !block.until && <span className="field-inline"><NumberField min={1} max={MAX_LOOPS} value={block.count} onCommit={(count) => ctx.edit(block.id, { count }, `count-${block.id}`)} aria-label={t('How many times')} style={{ width: 62 }} /> {t('rounds')}</span>}
      <span className="field-inline" title={t('Leaves the loop after this long, even in the middle of a round. 0 means no limit.')}>{t('at most')} <NumberField data-field="max-time" min={0} max={MAX_MINUTES * 60} value={Math.round(block.maxMs / 1000)} onCommit={(s) => ctx.edit(block.id, { maxMs: s * 1000 }, `max-${block.id}`)} aria-label={t('Time limit of the loop in seconds')} style={{ width: 56 }} /> {t('s')}</span>
    </>
  ),
  SELECT: ({ block, ctx }) => (
    <span className="field-inline">{t('wait up to')} <NumberField data-field="wait" min={0} max={MAX_WAIT_MS / 1000} value={Math.round(block.waitMs / 1000)} onCommit={(s) => ctx.edit(block.id, { waitMs: s * 1000 }, `wait-${block.id}`)} aria-label={t('Seconds to wait')} style={{ width: 52 }} /> {t('s')}</span>
  ),
  SET: ({ block, ctx }) => (
    <>
      <input type="text" data-field="name" maxLength={24} spellCheck={false} value={block.name} onChange={(e) => ctx.edit(block.id, { name: e.target.value }, `name-${block.id}`)} aria-label={t('Name of the value')} placeholder={t('name')} style={{ width: 88 }} />
      <span>=</span>
      <FormulaField value={block.formula} names={valueNames(ctx.flow)} onChange={(formula) => ctx.edit(block.id, { formula }, `formula-${block.id}`)} field="formula" label={t('Formula')} placeholder={t('for example {0}', 'count + 1')} width={150} />
    </>
  ),
  NOTIFY: ({ block, ctx }) => (
    <>
      <input type="text" data-field="text" maxLength={MAX_ALERT} value={block.text} onChange={(e) => ctx.edit(block.id, { text: e.target.value }, `text-${block.id}`)} aria-label={t('What the alert says')} title={t('A value in { } is filled in, for example {0}', '{count}')} placeholder={t('What the alert says')} style={{ width: 230 }} />
      <select data-field="sound" value={block.sound ? 'on' : 'off'} onChange={(e) => ctx.edit(block.id, { sound: e.target.value === 'on' })} aria-label={t('Sound')} style={{ width: 96 }}>
        <option value="on">{t('with sound')}</option>
        <option value="off">{t('silent')}</option>
      </select>
    </>
  ),
  CLIP: ({ block, ctx }) => (
    <input type="text" data-field="text" maxLength={MAX_ALERT} value={block.text} onChange={(e) => ctx.edit(block.id, { text: e.target.value }, `text-${block.id}`)} aria-label={t('What happened')} title={t('Keeps pictures and values of the 30 seconds before this. Put it where something went wrong.')} placeholder={t('What happened, for the list')} style={{ width: 210 }} />
  ),
  LIVE: ({ block, ctx }) => (
    <span className="field-inline">{t('at most')} <NumberField data-field="max-time" min={1} max={MAX_WAIT_MS / 1000} value={Math.max(1, Math.round(block.maxMs / 1000))} onCommit={(s) => ctx.edit(block.id, { maxMs: s * 1000 }, `max-${block.id}`)} aria-label={t('Time limit in seconds')} style={{ width: 52 }} /> {t('s')}</span>
  ),
  BREAK: ({ block, ctx }) => {
    const loops = leavable(ctx.flow, block.id);
    return <><LoopChoice block={block} ctx={ctx} loops={loops} />{loops.length > 0 && <span className="small muted">{t('and go on after it')}</span>}</>;
  },
  NEXT: ({ block, ctx }) => <><LoopChoice block={block} ctx={ctx} loops={loopsAround(ctx.flow, block.id)} /><span className="small muted">{t('without the rest of this one')}</span></>,
  CALL: ({ block, ctx }) => (
    <>
      <select data-field="function" value={block.functionId} onChange={(e) => ctx.chooseFunction(block.id, e.target.value)} aria-label={t('Function')} style={{ width: 170 }}>
        {!findFunction(ctx.flow, block.functionId) && <option value={block.functionId}>{t('Choose a function')}</option>}
        {ctx.flow.functions.map((fn) => <option key={fn.id} value={fn.id}>{fn.name}</option>)}
        <option value="+">{t('New function…')}</option>
      </select>
      <span className="small muted">{t('its blocks are further down')}</span>
    </>
  ),
  CLICK: ({ block, ctx }) => (
    <>
      <select data-field="action" value={block.action} onChange={(e) => ctx.edit(block.id, { action: e.target.value, double: false })} aria-label={t('What to do with the button')} style={{ width: 84 }}>
        <option value="CLICK">{t('Click once')}</option>
        <option value="DOWN">{t('Hold')}</option>
        <option value="UP">{t('Release')}</option>
      </select>
      <ClickKind block={block} ctx={ctx} />
      {block.action !== 'UP' && <PlaceEditor block={block} ctx={ctx} />}
    </>
  ),
  MOVE: ({ block, ctx }) => <PlaceEditor block={block} ctx={ctx} />,
  DRAG: ({ block, ctx }) => {
    const set = (fields, group) => ctx.edit(block.id, { to: { ...block.to, ...fields } }, group);
    return (
      <>
        <PlaceEditor block={block} ctx={ctx} />
        <span className="field-inline">{t('to')}
          <select value={block.to.kind} onChange={(e) => set({ kind: e.target.value })} aria-label={t('Drag to')} style={{ width: 96 }}>
            <option value="by">{t('a distance')}</option>
            <option value="point">{t('a fixed spot')}</option>
          </select>
          {block.to.kind === 'by' ? (
            <>
              <NumberField min={-MAX_OFFSET} max={MAX_OFFSET} value={block.to.dx} onCommit={(dx) => set({ dx }, `todx-${block.id}`)} aria-label={t('Pixels to the right')} style={{ width: 52 }} />
              <NumberField min={-MAX_OFFSET} max={MAX_OFFSET} value={block.to.dy} onCommit={(dy) => set({ dy }, `tody-${block.id}`)} aria-label={t('Pixels down')} style={{ width: 52 }} /> {t('px')}
            </>
          ) : <PointButton point={block.to.point} onPick={() => ctx.pickPoint((point) => set({ point }))} />}
        </span>
      </>
    );
  },
  SCROLL: ({ block, ctx }) => {
    const size = Math.abs(block.amount) || 1;
    return (
      <>
        <Segmented label={t('Direction')} value={block.amount > 0} options={[[false, t('Down')], [true, t('Up')]]} onChange={(up) => ctx.edit(block.id, { amount: up ? size : -size })} />
        <span className="field-inline"><NumberField min={1} max={MAX_SCROLL} value={size} onCommit={(n) => ctx.edit(block.id, { amount: block.amount > 0 ? n : -n }, `scroll-${block.id}`)} aria-label={t('How far')} style={{ width: 48 }} /> {t('notches')}</span>
      </>
    );
  },
  KEY: ({ block, ctx }) => (
    <>
      <select value={block.action} onChange={(e) => ctx.edit(block.id, { action: e.target.value })} aria-label={t('What to do with the key')} style={{ width: 76 }}>
        <option value="TAP">{t('Tap')}</option>
        <option value="DOWN">{t('Hold')}</option>
        <option value="UP">{t('Release')}</option>
      </select>
      <button type="button" className="step-key-set flow-key" onClick={() => ctx.pickKey({ key: block.key, onSelect: (key) => ctx.edit(block.id, { key }) })} title={t('Choose a key')}><KeyCap step={block} /></button>
      {block.action === 'TAP' && <span className="field-inline">{t('for')} <NumberField min={5} max={60000} value={block.duration} onCommit={(duration) => ctx.edit(block.id, { duration }, `dur-${block.id}`)} aria-label={t('Milliseconds')} style={{ width: 58 }} /> {t('ms')}</span>}
    </>
  ),
  WAIT: ({ block, ctx }) => (
    <span className="field-inline">
      <NumberField min={0} max={MAX_WAIT_MS} value={block.ms} onCommit={(ms) => ctx.edit(block.id, { ms }, `ms-${block.id}`)} aria-label={t('Milliseconds')} style={{ width: 68 }} /> {t('ms, ±')}
      <NumberField min={0} max={MAX_JITTER_MS} value={block.jitter} onCommit={(jitter) => ctx.edit(block.id, { jitter }, `jit-${block.id}`)} aria-label={t('Timing variation in milliseconds')} style={{ width: 54 }} />
    </span>
  ),
  MACRO: ({ block, ctx }) => (
    <>
      <select data-field="macro" value={block.macroId} onChange={(e) => ctx.edit(block.id, { macroId: e.target.value })} aria-label={t('Macro')} style={{ width: 170 }}>
        {!ctx.profiles.some((p) => p.id === block.macroId) && <option value={block.macroId}>{t('Choose a macro')}</option>}
        {ctx.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <span className="field-inline"><NumberField min={1} max={MAX_LOOPS} value={block.loops} onCommit={(loops) => ctx.edit(block.id, { loops }, `loops-${block.id}`)} aria-label={t('How many times')} style={{ width: 54 }} /> {t('times')}</span>
    </>
  )
};

/** A condition about numbers, in between the ones about pictures */
function ValueConditionRow({ block, condition, index, ctx }) {
  const names = valueNames(ctx.flow);
  return (
    <div className="condition" data-condition={index}>
      <div className="condition-main">
        {block.conditions.length > 1 && <span className="condition-join">{index === 0 ? '' : block.match === 'all' ? t('and') : t('or')}</span>}
        <Gauge size={14} className="flow-icon" />
        {names.length === 0 && !condition.formula ? <span className="small muted">{t('Add a value at the top first.')}</span> : (
          <ConditionField value={condition.formula} names={names} onChange={(formula) => ctx.editCondition(block.id, condition.id, { formula }, `formula-${condition.id}`)} />
        )}
        <span className="spacer" />
        <button type="button" className="btn quiet icon" onClick={() => ctx.removeCondition(block.id, condition.id)} title={t('Remove this condition')} aria-label={t('Remove this condition')}><X size={14} /></button>
      </div>
    </div>
  );
}

function ConditionRow({ block, condition, index, ctx }) {
  const [isOpen, setIsOpen] = useState(false);
  const set = (fields, group) => ctx.editCondition(block.id, condition.id, fields, group);
  const name = t('Picture {0}', block.conditions.filter((c) => !isValueCondition(c)).indexOf(condition) + 1);
  const anchor = anchorOf(block);
  const canBeNear = block.match === 'all' && condition.near && condition.near.from === anchor?.id;
  return (
    <div className="condition" data-condition={index}>
      <div className="condition-main">
        {block.conditions.length > 1 && <span className="condition-join">{index === 0 ? '' : block.match === 'all' ? t('and') : t('or')}</span>}
        <Thumb look={condition.looks[0]} label={name} />
        <Segmented label={name} value={condition.not} options={[[false, t('is there')], [true, t('is not there')]]} onChange={(not) => set({ not })} />
        <span className="field-inline" title={t('How alike it has to be. Lower finds more, but may take something else for it.')}>
          {t('at least')} <NumberField data-field="min" min={50} max={99} value={Math.round(condition.min * 100)} onCommit={(n) => set({ min: n / 100 }, `min-${condition.id}`)} aria-label={t('Similarity in percent')} style={{ width: 46 }} /> %
        </span>
        <span className="spacer" />
        <button type="button" className="btn quiet icon" data-action="condition-options" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)} title={t('More settings')} aria-label={t('More settings for {0}', name)}><SlidersHorizontal size={13} /></button>
        <button type="button" className="btn quiet icon" onClick={() => ctx.removeCondition(block.id, condition.id)} title={t('Remove this picture')} aria-label={t('Remove {0}', name)}><X size={14} /></button>
      </div>
      {isOpen && (
        <div className="condition-more">
          <label className="check"><input type="checkbox" checked={condition.color} onChange={(e) => set({ color: e.target.checked })} /> {t('Color must match too')}</label>
          {canBeNear && (
            <label className="check"><input type="checkbox" checked={isNearUsed(block, condition)} onChange={(e) => set({ near: { ...condition.near, on: e.target.checked } })} /> {t('Must be in the same place next to picture')} {block.conditions.filter((c) => !isValueCondition(c)).indexOf(anchor) + 1}</label>
          )}
          <div className="looks">
            <span>{t('Counts as the same:')}</span>
            {condition.looks.map((look, i) => (
              <span key={look.id} className="look">
                <Thumb look={look} label={t('Look {0}', i + 1)} />
                {condition.looks.length > 1 && <button type="button" onClick={() => set({ looks: condition.looks.filter((l) => l.id !== look.id) })} title={t('Remove this look')} aria-label={t('Remove look {0}', i + 1)}><X size={11} /></button>}
              </span>
            ))}
            {condition.looks.length < MAX_LOOKS && <button type="button" className="btn quiet" onClick={() => ctx.addLook(block, condition)} title={t('For example the same button while the mouse is over it')}><Plus size={12} /> {t('Another look')}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function IfBlock({ block, ctx }) {
  const setWait = (seconds) => ctx.edit(block.id, { waitMs: seconds * 1000 }, `wait-${block.id}`);
  const pictures = block.conditions.filter((c) => !isValueCondition(c)).length;
  const isOnlyValues = pictures === 0 && block.conditions.length > 0;
  return (
    <div className="if-body">
      {block.conditions.map((c, i) => (isValueCondition(c)
        ? <ValueConditionRow key={c.id} block={block} condition={c} index={i} ctx={ctx} />
        : <ConditionRow key={c.id} block={block} condition={c} index={i} ctx={ctx} />))}
      <div className="if-tools">
        {block.conditions.length < MAX_CONDITIONS && <button type="button" className="btn quiet" data-action="add-picture" onClick={() => ctx.addPictures(block)}><Plus size={13} /> {pictures ? t('And another picture') : t('Capture a picture')}</button>}
        {block.conditions.length < MAX_CONDITIONS && <button type="button" className="btn quiet" data-action="add-condition" onClick={() => ctx.addValueCondition(block)} title={t('A condition about a value, such as a bar that is less than half full')}><Plus size={13} /> {t('Value')}</button>}
        {block.conditions.length > 1 && <Segmented label={t('How many have to fit')} value={block.match} options={[['all', t('all (and)')], ['any', t('any (or)')]]} onChange={(match) => ctx.edit(block.id, { match })} />}
        {!isOnlyValues && <button type="button" className="btn quiet" data-action="area" onClick={() => ctx.pickArea(block)} title={t('A smaller part is faster and safer')}>{!block.area ? t('Searches the whole window') : block.area.on ? t('Searches in a panel') : t('Searches in a part')}</button>}
        {block.area && !isOnlyValues && <button type="button" className="btn quiet icon" onClick={() => ctx.edit(block.id, { area: null })} title={t('Search the whole window again')} aria-label={t('Search the whole window again')}><X size={13} /></button>}
        <span className="spacer" />
        <span className="field-inline" title={t('It only counts when so many looks in a row agree, about 15 a second. For things that flicker or are covered for a moment.')}><NumberField data-field="sure" min={1} max={MAX_SURE} value={block.sure} onCommit={(sure) => ctx.edit(block.id, { sure }, `sure-${block.id}`)} aria-label={t('Looks in a row')} style={{ width: 42 }} /> {block.sure === 1 ? t('look') : t('looks in a row')}</span>
        {block.type === 'IF' && <span className="field-inline">{t('wait up to')} <NumberField data-field="wait" min={0} max={MAX_WAIT_MS / 1000} value={Math.round(block.waitMs / 1000)} onCommit={setWait} aria-label={t('Seconds to wait')} style={{ width: 48 }} /> {t('s')}</span>}
        {!isOnlyValues && <button type="button" className="btn" data-action="test" disabled={pictures === 0} onClick={() => ctx.test(block)} title={t('Shows on the screen what is found right now')}><ScanSearch size={13} /> {t('Test')}</button>}
      </div>
    </div>
  );
}

const RULE_NAMES = { follow: 'Keep on target', when: 'Hold while…', release: 'Let go at the right moment' };

/** One key of live control, and what decides whether it is held */
function RuleRow({ block, rule, ctx }) {
  const [isOpen, setIsOpen] = useState(false);
  const readings = sensorNames(ctx.flow);
  const names = valueNames(ctx.flow);
  const set = (fields, group) => ctx.edit(block.id, { rules: block.rules.map((r) => (r.id === rule.id ? { ...r, ...fields } : r)) }, group && `${group}-${rule.id}`);
  const remove = () => ctx.edit(block.id, { rules: block.rules.filter((r) => r.id !== rule.id) });
  const number = (field, text, min, max, title, step) => (
    <label className="field-inline" title={t(title)}>{t(text)} {step
      ? <input type="number" step={step} min={min} max={max} data-field={field} defaultValue={rule[field]} key={rule[field]} onBlur={(e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) set({ [field]: Math.max(min, Math.min(max, n)) }, field); }} style={{ width: 58 }} />
      : <NumberField data-field={field} min={min} max={max} value={rule[field]} onCommit={(n) => set({ [field]: n }, field)} style={{ width: 58 }} />}</label>
  );
  const valueSelect = (
    <select data-field="watched" value={rule.value} onChange={(e) => set({ value: e.target.value })} aria-label={t('Value to watch')} style={{ width: 104 }}>
      {!readings.includes(rule.value) && <option value={rule.value}>{rule.value || t('Choose a value')}</option>}
      {readings.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
  return (
    <div className="condition rule" data-rule={rule.kind}>
      <div className="condition-main">
        <select data-field="kind" value={rule.kind} onChange={(e) => set({ kind: e.target.value })} aria-label={t('Kind of control')} style={{ width: 150 }}>
          {RULE_KINDS.map((kind) => <option key={kind} value={kind}>{t(RULE_NAMES[kind])}</option>)}
        </select>
        <button type="button" className="step-key-set flow-key" data-action="rule-key" onClick={() => ctx.pickKey({ key: rule.key, withMouse: true, onSelect: (key) => set({ key }) })} title={t('Choose a key or a mouse button')}><KeyCap step={{ key: rule.key, action: 'TAP' }} /></button>
        {rule.kind === 'follow' && (
          <>
            <span className="field-inline">{t('keeps')} {valueSelect}</span>
            <span className="field-inline grow">{t('at')} <FormulaField value={rule.target} names={names} live onChange={(target) => set({ target }, 'target')} field="target" label={t('Target')} placeholder={t('a value or a number')} width={110} /></span>
            <Segmented label={t('What holding it does')} value={rule.up} options={[[true, t('holding: more')], [false, t('holding: less')]]} onChange={(up) => set({ up })} />
          </>
        )}
        {rule.kind === 'when' && <span className="field-inline grow">{t('while')} <FormulaField value={rule.on} names={names} live onChange={(on) => set({ on }, 'on')} field="on" label={t('Held while')} placeholder={`${readings[0] || 'bar'} < 40`} width={150} /></span>}
        {rule.kind === 'release' && (
          <>
            <span className="field-inline">{t('when')} {valueSelect}</span>
            {number('level', 'reaches', 0, 100, 'The key is held from the start and let go of when the value gets here', 'any')}
          </>
        )}
        <span className="spacer" />
        <button type="button" className="btn quiet icon" data-action="rule-options" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)} title={t('Fine tuning')} aria-label={t('Fine tuning')}><SlidersHorizontal size={13} /></button>
        <button type="button" className="btn quiet icon" onClick={remove} title={t('Remove this key')} aria-label={t('Remove this key')}><X size={14} /></button>
      </div>
      {isOpen && (
        <div className="condition-more">
          {rule.kind === 'follow' && (
            <>
              {number('lead', 'looks ahead (ms)', 0, 2000, 'How far ahead the value is guessed from its speed. More brakes earlier.')}
              {number('targetLead', 'target ahead (ms)', 0, 2000, 'The same for the target, when it moves')}
              {number('shift', 'aims higher by', -100, 100, 'Added to the target', 'any')}
              {number('dead', 'quiet zone ±', 0, 50, 'Inside of this nothing changes, so the key does not flutter', 'any')}
            </>
          )}
          {rule.kind === 'when' && <span className="field-inline grow">{t('until')} <FormulaField value={rule.off} names={names} live onChange={(off) => set({ off }, 'off')} field="off" label={t('Held until')} placeholder={t('as soon as that is over')} width={150} /></span>}
          {rule.kind === 'release'
            ? number('late', 'later by (ms)', -500, 500, 'For games that react early or late. Negative is earlier.')
            : number('sure', 'looks in a row', 1, 20, 'So many looks have to agree before the key changes')}
        </div>
      )}
    </div>
  );
}

function LiveBlock({ block, ctx }) {
  const names = valueNames(ctx.flow);
  const readings = sensorNames(ctx.flow);
  const addRule = () => ctx.edit(block.id, { rules: [...block.rules, createRule({ kind: 'follow', value: readings[0] || '', target: readings[1] || '50' })] });
  return (
    <div className="if-body">
      {readings.length === 0 && <p className="small muted live-hint">{t('Live control needs values from the screen. Add one at the top first.')}</p>}
      {block.rules.map((rule) => <RuleRow key={rule.id} block={block} rule={rule} ctx={ctx} />)}
      <div className="if-tools">
        {block.rules.length < MAX_RULES && <button type="button" className="btn quiet" data-action="add-rule" onClick={addRule}><Plus size={13} /> {t('Key to control')}</button>}
        <span className="field-inline grow">{t('ends when')} <FormulaField value={block.until} names={names} live onChange={(until) => ctx.edit(block.id, { until }, `until-${block.id}`)} field="until" label={t('Ends when')} placeholder={readings[0] ? `age(${readings[0]}) > 0.5` : t('the time is over')} width={150} /></span>
        {block.until.trim() && <span className="field-inline" title={t('So many looks have to agree before it ends')}><NumberField min={1} max={60} value={block.sure} onCommit={(sure) => ctx.edit(block.id, { sure }, `sure-${block.id}`)} aria-label={t('Looks in a row')} style={{ width: 46 }} /> {t('looks in a row')}</span>}
      </div>
    </div>
  );
}

/** Loops inside each other get different colors. "Leave" has the color of the loop it leaves. */
const loopColor = (block, flow) => {
  const loop = block.type === 'BREAK' || block.type === 'NEXT' ? loopLeftBy(flow, block) : block.type === 'REPEAT' ? block : null;
  return loop?.type === 'REPEAT' && `loop-${loopsAround(flow, loop.id).length % 3}`;
};

export const FlowBlock = React.memo(function FlowBlock({ block, index, parentId, branch, ctx }) {
  useLanguage(); // draws it again, although none of its own data changed
  const Icon = ICONS[block.type];
  const Editor = EDITORS[block.type];
  const problem = ctx.problems.find((p) => p.blockId === block.id);
  const at = { parentId, branch, index };
  const isWait = (block.type === 'IF' && block.waitMs > 0) || block.type === 'SELECT' || block.type === 'LIVE';
  const loopNumber = ctx.loopNumbers.get(block.id);
  const note = ctx.notes.get(block.id);
  const className = ['flow-block', block.off && 'off', loopColor(block, ctx.flow), ctx.currentId === block.id && 'current', ctx.dragId === block.id && 'dragged', ctx.isDropAt(at) && 'drop-target', problem && 'has-problem'].filter(Boolean).join(' ');

  return (
    <div className={className} data-block={block.type} data-block-id={block.id}>
      <div className="flow-row" onDragOver={(e) => ctx.dragOver(e, at)} onDrop={(e) => ctx.drop(e, at)}>
        <button
          type="button"
          className="flow-handle"
          draggable
          onDragStart={(e) => ctx.dragStart(e, block.id)}
          onDragEnd={ctx.dragEnd}
          onKeyDown={(e) => ctx.moveByKey(e, block.id, at)}
          title={t('Drag to move. With the keyboard: Alt and the up or down arrow.')}
          aria-label={t('Move this block')}
        ><GripVertical size={12} /></button>
        <Icon size={14} className="flow-icon" />
        <strong className="flow-title">{block.type === 'IF' ? (isWait ? t('Wait until') : t('If')) : block.type === 'CASE' ? t('Choice {0}', index + 1) : loopNumber ? t('Loop {0}', loopNumber) : t(NAMES[block.type])}</strong>
        {Editor && <Editor block={block} ctx={ctx} />}
        <span className="spacer" />
        {block.off && <span className="badge">{t('Switched off')}</span>}
        <div className="step-actions">
          <button type="button" className="btn quiet icon" data-action="switch-off" aria-pressed={!!block.off} onClick={() => ctx.switchOff(block)} title={block.off ? t('Switch this block on again') : t('Switch this block off. It stays here, but is not done.')} aria-label={block.off ? t('Switch this block on again') : t('Switch this block off')}>{block.off ? <Power size={13} /> : <PowerOff size={13} />}</button>
          <button type="button" className="btn quiet icon" onClick={() => ctx.duplicate(block.id)} title={t('Duplicate')} aria-label={t('Duplicate this block')}><Copy size={13} /></button>
          <button type="button" className="btn quiet icon" data-action="delete" onClick={() => ctx.remove(block.id)} title={t('Delete')} aria-label={t('Delete this block')}><Trash2 size={13} /></button>
        </div>
      </div>
      {hasConditions(block) && <IfBlock block={block} ctx={ctx} />}
      {block.type === 'LIVE' && <LiveBlock block={block} ctx={ctx} />}
      {problem && <p className="flow-problem">{problem.text}</p>}
      {note && <p className="flow-problem note">{note}</p>}
      {block.type === 'SELECT' && <CaseList block={block} ctx={ctx} />}
      {isCheck(block) && <Branch label={t('Then')} mood="yes" blocks={block.then} parentId={block.id} branch="then" ctx={ctx} />}
      {block.else && <Branch label={isWait ? t('If the time is over') : t('Otherwise')} mood="no" blocks={block.else} parentId={block.id} branch="else" ctx={ctx} />}
      {block.type === 'REPEAT' && (
        <Branch label={t('In each round of loop {0}', loopNumber)} mood="loop" blocks={block.body} parentId={block.id} branch="body" ctx={ctx} addLabel={t('Add to loop {0}', loopNumber)}>
          <p className="flow-loop-end"><CornerLeftUp size={12} /> {block.until ? t('End of loop {0}. Is it done? Otherwise back to its start', loopNumber) : t('End of loop {0}, back to its start', loopNumber)}</p>
        </Branch>
      )}
    </div>
  );
});

/** The choices of a SELECT. The first one that is there decides how it goes on. */
function CaseList({ block, ctx }) {
  const end = { parentId: block.id, branch: 'cases', index: block.cases.length };
  return (
    <div className="flow-branch cases" data-branch="cases">
      <span className="flow-branch-label">{t('The first one that is there counts')}</span>
      {block.cases.map((c, i) => <FlowBlock key={c.id} block={c} index={i} parentId={block.id} branch="cases" ctx={ctx} />)}
      {block.cases.length < MAX_CASES && (
        <div className={`flow-add ${ctx.isDropAt(end) ? 'drop-target' : ''}`} onDragOver={(e) => ctx.dragOver(e, end)} onDrop={(e) => ctx.drop(e, end)}>
          <button type="button" className="btn quiet" data-action="add-case-picture" onClick={() => ctx.add('case-picture', end)}><Plus size={13} /> {t('Choice: a picture')}</button>
          <button type="button" className="btn quiet" data-action="add-case-value" onClick={() => ctx.add('case-value', end)}><Plus size={13} /> {t('Choice: a value')}</button>
        </div>
      )}
    </div>
  );
}

const Branch = ({ label, mood, children, ...list }) => (
  <div className={`flow-branch ${mood}`} data-branch={list.branch}>
    <span className="flow-branch-label">{label}</span>
    <FlowList {...list} />
    {children}
  </div>
);

export function FlowList({ blocks, parentId, branch, ctx, addLabel = t('Add') }) {
  const key = `${parentId || ''}/${branch}`;
  const isOpen = ctx.openPalette === key;
  const end = { parentId, branch, index: blocks.length };
  const isInLoop = !!parentId && (ctx.loopNumbers.has(parentId) || loopsAround(ctx.flow, parentId).length > 0);
  const isInFunction = !!parentId && !!(findFunction(ctx.flow, parentId) || findBlock(ctx.flow, parentId)?.root);
  const noUse = (type) => (type === 'BREAK' && !isInLoop && !isInFunction) || (type === 'NEXT' && !isInLoop && (isInFunction || ctx.flow.loopMode === 'once'));
  return (
    <>
      {blocks.map((b, i) => <FlowBlock key={b.id} block={b} index={i} parentId={parentId} branch={branch} ctx={ctx} />)}
      <div className={`flow-add ${ctx.isDropAt(end) ? 'drop-target' : ''}`} onDragOver={(e) => ctx.dragOver(e, end)} onDrop={(e) => ctx.drop(e, end)}>
        {isOpen ? (
          <div className="palette" role="group" aria-label={t('Block to add')}>
            {PALETTE.map(([title, entries]) => (
              <div key={title} className="palette-group">
                <span className="small muted">{t(title)}</span>
                <div>{entries.map(([type, label, Icon]) => <button key={type} type="button" className="btn" data-add={type} disabled={noUse(type)} title={noUse(type) ? t('Only inside a loop') : undefined} onClick={() => ctx.add(type, end)}><Icon size={13} /> {t(label)}</button>)}</div>
              </div>
            ))}
            <button type="button" className="btn quiet icon" onClick={() => ctx.setOpenPalette(null)} aria-label={t('Close')} title={t('Close')}><X size={14} /></button>
          </div>
        ) : (
          <button type="button" className="btn quiet" data-action="add" onClick={() => ctx.setOpenPalette(key)}><Plus size={13} /> {addLabel}</button>
        )}
      </div>
    </>
  );
}
