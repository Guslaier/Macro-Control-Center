import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown, Clock, Copy, Crosshair, GripVertical, Keyboard, ListVideo, MousePointer2, MousePointerClick, Move, OctagonX,
  Plus, Repeat, ScanSearch, SlidersHorizontal, Trash2, X
} from 'lucide-react';
import { MAX_JITTER_MS, MAX_LOOPS } from '../services/macroModel.js';
import { MAX_CONDITIONS, MAX_LOOKS, MAX_OFFSET, MAX_SCROLL, MAX_WAIT_MS, anchorOf, isNearUsed, sourceOf } from '../services/flowModel.js';
import { KeyCap } from './MacroSequence';
import { NumberField } from './NumberField';
import { Segmented } from './ui';
import { t, useLanguage } from '../services/language.js';

const ICONS = {
  IF: ScanSearch, REPEAT: Repeat, CLICK: MousePointerClick, MOVE: MousePointer2, DRAG: Move, SCROLL: ArrowUpDown,
  KEY: Keyboard, WAIT: Clock, MACRO: ListVideo, STOP: OctagonX
};
const NAMES = { REPEAT: 'Repeat', CLICK: 'Click', MOVE: 'Move mouse', DRAG: 'Drag', SCROLL: 'Scroll', KEY: 'Key', WAIT: 'Wait', MACRO: 'Run macro', STOP: 'Stop the flow' };

/** What "+ Add" offers. The first three start by capturing a picture. */
export const PALETTE = [
  ['if', 'If a picture is there', ScanSearch],
  ['wait-for', 'Wait for a picture', ScanSearch],
  ['wait-gone', 'Wait until it is gone', ScanSearch],
  ['CLICK', 'Click', MousePointerClick],
  ['KEY', 'Key', Keyboard],
  ['WAIT', 'Wait', Clock],
  ['MACRO', 'Run macro', ListVideo],
  ['MOVE', 'Move mouse', MousePointer2],
  ['DRAG', 'Drag', Move],
  ['SCROLL', 'Scroll', ArrowUpDown],
  ['REPEAT', 'Repeat', Repeat],
  ['STOP', 'Stop the flow', OctagonX]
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
    <option value="double">{t('Double')}</option>
    <option value="right">{t('Right')}</option>
    <option value="middle">{t('Middle')}</option>
  </select>
);

const EDITORS = {
  REPEAT: ({ block, ctx }) => (
    <>
      <Segmented label={t('How often')} value={block.forever} options={[[false, t('Times')], [true, t('Until stopped')]]} onChange={(forever) => ctx.edit(block.id, { forever })} />
      {!block.forever && <NumberField min={1} max={MAX_LOOPS} value={block.count} onCommit={(count) => ctx.edit(block.id, { count }, `count-${block.id}`)} aria-label={t('How many times')} style={{ width: 62 }} />}
    </>
  ),
  CLICK: ({ block, ctx }) => (
    <>
      <ClickKind block={block} ctx={ctx} />
      <PlaceEditor block={block} ctx={ctx} />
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
      <button type="button" className="step-key-set flow-key" onClick={() => ctx.pickKey(block)} title={t('Choose a key')}><KeyCap step={block} /></button>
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

function ConditionRow({ block, condition, index, ctx }) {
  const [isOpen, setIsOpen] = useState(false);
  const set = (fields, group) => ctx.editCondition(block.id, condition.id, fields, group);
  const name = t('Picture {0}', index + 1);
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
            <label className="check"><input type="checkbox" checked={isNearUsed(block, condition)} onChange={(e) => set({ near: { ...condition.near, on: e.target.checked } })} /> {t('Must be in the same place next to picture')} {block.conditions.indexOf(anchor) + 1}</label>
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
  return (
    <div className="if-body">
      {block.conditions.map((c, i) => <ConditionRow key={c.id} block={block} condition={c} index={i} ctx={ctx} />)}
      <div className="if-tools">
        {block.conditions.length < MAX_CONDITIONS && <button type="button" className="btn quiet" data-action="add-picture" onClick={() => ctx.addPictures(block)}><Plus size={13} /> {block.conditions.length ? t('And another picture') : t('Capture a picture')}</button>}
        {block.conditions.length > 1 && <Segmented label={t('How many have to fit')} value={block.match} options={[['all', t('all (and)')], ['any', t('any (or)')]]} onChange={(match) => ctx.edit(block.id, { match })} />}
        <button type="button" className="btn quiet" data-action="area" onClick={() => ctx.pickArea(block)} title={t('A smaller part is faster and safer')}>{block.area ? t('Searches in a part') : t('Searches the whole window')}</button>
        {block.area && <button type="button" className="btn quiet icon" onClick={() => ctx.edit(block.id, { area: null })} title={t('Search the whole window again')} aria-label={t('Search the whole window again')}><X size={13} /></button>}
        <span className="spacer" />
        <span className="field-inline">{t('wait up to')} <NumberField data-field="wait" min={0} max={MAX_WAIT_MS / 1000} value={Math.round(block.waitMs / 1000)} onCommit={setWait} aria-label={t('Seconds to wait')} style={{ width: 48 }} /> {t('s')}</span>
        <button type="button" className="btn" data-action="test" disabled={block.conditions.length === 0} onClick={() => ctx.test(block)} title={t('Shows on the screen what is found right now')}><ScanSearch size={13} /> {t('Test')}</button>
      </div>
    </div>
  );
}

export const FlowBlock = React.memo(function FlowBlock({ block, index, parentId, branch, ctx }) {
  useLanguage(); // draws it again, although none of its own data changed
  const Icon = ICONS[block.type];
  const Editor = EDITORS[block.type];
  const problem = ctx.problems.find((p) => p.blockId === block.id);
  const at = { parentId, branch, index };
  const isWait = block.type === 'IF' && block.waitMs > 0;
  const className = ['flow-block', ctx.currentId === block.id && 'current', ctx.dragId === block.id && 'dragged', ctx.isDropAt(at) && 'drop-target', problem && 'has-problem'].filter(Boolean).join(' ');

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
        <strong className="flow-title">{block.type === 'IF' ? (isWait ? t('Wait until') : t('If')) : t(NAMES[block.type])}</strong>
        {Editor && <Editor block={block} ctx={ctx} />}
        <span className="spacer" />
        <div className="step-actions">
          <button type="button" className="btn quiet icon" onClick={() => ctx.duplicate(block.id)} title={t('Duplicate')} aria-label={t('Duplicate this block')}><Copy size={13} /></button>
          <button type="button" className="btn quiet icon" data-action="delete" onClick={() => ctx.remove(block.id)} title={t('Delete')} aria-label={t('Delete this block')}><Trash2 size={13} /></button>
        </div>
      </div>
      {block.type === 'IF' && <IfBlock block={block} ctx={ctx} />}
      {problem && <p className="flow-problem">{problem.text}</p>}
      {block.type === 'IF' && (
        <>
          <Branch label={t('Then')} mood="yes" blocks={block.then} parentId={block.id} branch="then" ctx={ctx} />
          <Branch label={isWait ? t('If the time is over') : t('Otherwise')} mood="no" blocks={block.else} parentId={block.id} branch="else" ctx={ctx} />
        </>
      )}
      {block.type === 'REPEAT' && <Branch label={t('Each time')} mood="loop" blocks={block.body} parentId={block.id} branch="body" ctx={ctx} />}
    </div>
  );
});

const Branch = ({ label, mood, ...list }) => (
  <div className={`flow-branch ${mood}`} data-branch={list.branch}>
    <span className="flow-branch-label">{label}</span>
    <FlowList {...list} />
  </div>
);

export function FlowList({ blocks, parentId, branch, ctx }) {
  const key = `${parentId || ''}/${branch}`;
  const isOpen = ctx.openPalette === key;
  const end = { parentId, branch, index: blocks.length };
  return (
    <>
      {blocks.map((b, i) => <FlowBlock key={b.id} block={b} index={i} parentId={parentId} branch={branch} ctx={ctx} />)}
      <div className={`flow-add ${ctx.isDropAt(end) ? 'drop-target' : ''}`} onDragOver={(e) => ctx.dragOver(e, end)} onDrop={(e) => ctx.drop(e, end)}>
        {isOpen ? (
          <div className="palette" role="group" aria-label={t('Block to add')}>
            {PALETTE.map(([type, label, Icon]) => <button key={type} type="button" className="btn" data-add={type} onClick={() => ctx.add(type, end)}><Icon size={13} /> {t(label)}</button>)}
            <button type="button" className="btn quiet icon" onClick={() => ctx.setOpenPalette(null)} aria-label={t('Close')} title={t('Close')}><X size={14} /></button>
          </div>
        ) : (
          <button type="button" className="btn quiet" data-action="add" onClick={() => ctx.setOpenPalette(key)}><Plus size={13} /> {t('Add')}</button>
        )}
      </div>
    </>
  );
}
