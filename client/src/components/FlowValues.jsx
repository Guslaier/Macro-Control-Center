import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Crosshair, Gauge, Hash, Image, Percent, Plus, ScanEye, SlidersHorizontal, Trash2 } from 'lucide-react';
import { COLOR_KINDS, MAX_SENSORS, digitsOf, freeName, normalizeSensor, renameSensor, sensorProblem, setNames, toSensors, withSigns } from '../services/flowModel.js';
import { showValue } from '../services/formula.js';
import { NumberField } from './NumberField';
import { Menu } from './ui';
import { t } from '../services/language.js';

const KINDS = {
  bar: { name: 'How full a bar is', Icon: Gauge, first: 'bar' },
  spot: { name: 'Where a color is', Icon: Crosshair, first: 'spot' },
  share: { name: 'How much of a color', Icon: Percent, first: 'color' },
  number: { name: 'A number that is written there', Icon: Hash, first: 'number' },
  picture: { name: 'Where a picture is', Icon: Image, first: 'picture' },
  copy: { name: 'Where a live picture is', Icon: ScanEye, first: 'target' }
};
const DIRECTION_NAMES = { right: '0 left, 100 right', left: '0 right, 100 left', up: '0 bottom, 100 top', down: '0 top, 100 bottom' };
const WATCH_GAP_MS = 90;
const WATCH_GAP_LIVE_MS = 400; // live control needs the time itself
const api = typeof window !== 'undefined' ? window.electronAPI?.flow : undefined;

/** Text that only counts once it is finished, such as a name that other things refer to */
function NameField({ value, onCommit, ...props }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text.trim() !== value) onCommit(text.trim()); };
  return <input {...props} type="text" maxLength={24} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

/** A name above each area. Where two would cover each other, one goes higher, or below at the top edge. */
function labelsOf(values, line) {
  const [high, wide] = [line * 10, line * 5.2];
  const placed = [];
  const all = Object.entries(values).filter(([, v]) => v.area).map(([name, v]) => ({ name, area: v.area, text: `${name} ${v.value === null ? '?' : showValue(v.value)}` }));
  for (const { name, area, text } of all.sort((a, b) => a.area.x - b.area.x)) {
    const isFree = (y) => !placed.some((p) => Math.abs(p.y - y) < high && area.x < p.x + p.text.length * wide && p.x < area.x + text.length * wide);
    const up = Array.from({ length: 6 }, (_, i) => area.y - line * 3 - i * high).filter((y) => y > high * 0.9);
    const down = Array.from({ length: 6 }, (_, i) => area.y + area.h + (i + 1) * high);
    placed.push({ name, text, x: area.x, y: [...up, ...down].find(isFree) ?? area.y });
  }
  return placed;
}

/** What the app sees right now: the window, where each value is read, and the values */
function LiveView({ flow, mode, isLiveControl, onValues }) {
  const [seen, setSeen] = useState(null);
  const [error, setError] = useState('');
  const latest = useRef({});
  latest.current = { flow, mode, isLiveControl, onValues };
  useEffect(() => {
    let isCurrent = true;
    (async () => {
      while (isCurrent) {
        const { flow: f, mode: m } = latest.current;
        const names = f.sensors.filter((s) => !sensorProblem(f, s)).map((s) => s.name);
        const answer = await api.watch({ process: f.process, mode: m, sensors: toSensors(f, names), width: 900, isHurried: true });
        if (!isCurrent) return;
        setError(answer.ok ? '' : answer.error);
        if (answer.ok) {
          setSeen(answer.result);
          latest.current.onValues(answer.result.values);
        }
        await new Promise((r) => setTimeout(r, !answer.ok ? 700 : latest.current.isLiveControl ? WATCH_GAP_LIVE_MS : WATCH_GAP_MS));
      }
    })();
    return () => {
      isCurrent = false;
      latest.current.onValues(null);
    };
  }, []);

  if (error) return <div className="notice error"><AlertTriangle size={14} /> <span>{error}</span></div>;
  if (!seen) return <p className="small muted live-wait">{t('Looking…')}</p>;
  const line = Math.max(1, seen.w / 450);
  return (
    <div className="live-view" id="live-view">
      <img src={`data:image/jpeg;base64,${seen.image}`} alt={t('What the app sees')} />
      <svg viewBox={`0 0 ${seen.w} ${seen.h}`} preserveAspectRatio="none" aria-hidden="true">
        {Object.entries(seen.values).map(([name, v]) => (
          <g key={name}>
            {v.area && <rect x={v.area.x} y={v.area.y} width={v.area.w} height={v.area.h} fill="none" stroke={v.seen ? '#56c990' : '#efb955'} strokeWidth={line} />}
            {v.hit && <rect x={v.hit.x} y={v.hit.y} width={v.hit.w} height={v.hit.h} fill="rgb(143 179 255 / .25)" stroke="#8fb3ff" strokeWidth={line} />}
          </g>
        ))}
        {labelsOf(seen.values, line).map(({ name, text, x, y }) => <text key={name} x={x} y={y} fontSize={line * 9} fill="#fff" stroke="#000" strokeWidth={line * 2} paintOrder="stroke">{text}</text>)}
      </svg>
    </div>
  );
}

/** More digits for a number, from what the window shows right now */
function Teach({ flow, mode, sensor, set, now }) {
  const [says, setSays] = useState('');
  const [answer, setAnswer] = useState(null); // { isGood, text }
  const { known, missing } = digitsOf(sensor);
  const learn = async () => {
    const text = says.replace(/\s/g, '');
    if (!text) return;
    const r = await api.learn({ process: flow.process, mode, sensor: toSensors(flow, [sensor.name])[0], says: text });
    if (!r.ok) setAnswer({ text: r.error });
    else if (r.result.count !== [...text].length) setAnswer({ text: t('It sees {0} signs here, and you typed {1}. Change the frame, the color or the difference.', r.result.count, [...text].length) });
    else if (r.result.alike) setAnswer({ text: t('Two signs look the same here, but you typed {0} and {1}.', ...r.result.alike) });
    else {
      const { signs, wrong } = r.result;
      set({ signs: withSigns(sensor, signs, wrong).signs });
      setSays('');
      setAnswer({ isGood: true, text: wrong.length ? t('Learned {0}. It looks the same as what it knew as {1}, so that is forgotten.', wrong[0].text, wrong[0].was) : signs.length ? t('Learned.') : t('It knew these already.') });
    }
  };
  return (
    <div className="value-teach">
      <label className="field-inline">{t('It says now')} <input type="text" data-field="says" maxLength={24} spellCheck={false} value={says} onChange={(e) => setSays(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') learn(); }} style={{ width: 90 }} /></label>
      <button type="button" className="btn" data-action="learn" disabled={!says.trim()} onClick={learn}>{t('Learn')}</button>
      <span className="small muted">{known ? t('Knows {0}.', [...known].join(' ')) : ''} {missing ? t('Not seen yet: {0}.', [...missing].join(' ')) : ''} {now?.text?.includes('?') ? t('Reads {0} right now.', now.text) : ''}</span>
      {answer && <span className={`small ${answer.isGood ? 'good-text' : 'error-text'}`} role="status">{answer.text}</span>}
    </div>
  );
}

function ValueRow({ flow, mode, sensor, now, edit, onSetUp, isLocked }) {
  const [isOpen, setIsOpen] = useState(false);
  const set = (fields, group) => edit((f) => ({ ...f, sensors: f.sensors.map((s) => (s.id === sensor.id ? { ...s, ...fields } : s)) }), group);
  const { name: kindName, Icon } = KINDS[sensor.kind];
  const problem = sensorProblem(flow, sensor);
  const hasColors = COLOR_KINDS.includes(sensor.kind);
  const isNumber = sensor.kind === 'number';
  return (
    <div className={`value-row ${problem ? 'has-problem' : ''}`} data-value={sensor.name}>
      <div className="value-main">
        <Icon size={14} className="flow-icon" aria-hidden="true" />
        <NameField value={sensor.name} onCommit={(name) => edit((f) => renameSensor(f, sensor.id, name))} disabled={isLocked} aria-label={t('Name of the value')} title={t('The name formulas use')} />
        <span className="value-kind small muted ellipsis">{t(kindName)}</span>
        <span className="value-colors">{sensor.colors.map((c, i) => <i key={i} style={{ background: `rgb(${c.join(' ')})` }} />)}</span>
        <ValueNow now={now} isNumber={isNumber} />
        <button type="button" className={`btn ${problem ? 'primary' : ''}`} data-action="set-up" disabled={isLocked} onClick={() => onSetUp(sensor)}>{problem ? t('Choose on the screen') : t('Change')}</button>
        <button type="button" className="btn quiet icon" data-action="value-options" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)} title={t('More settings')} aria-label={t('More settings for {0}', sensor.name)}><SlidersHorizontal size={13} /></button>
        <button type="button" className="btn quiet icon" data-action="remove-value" disabled={isLocked} onClick={() => edit((f) => ({ ...f, sensors: f.sensors.filter((s) => s.id !== sensor.id) }))} title={t('Delete')} aria-label={t('Delete {0}', sensor.name)}><Trash2 size={13} /></button>
      </div>
      {isOpen && (
        <fieldset className="value-more" disabled={isLocked}>
          {sensor.kind !== 'share' && !isNumber && (
            <label className="field-inline">{t('Direction')}
              <select value={sensor.dir} onChange={(e) => set({ dir: e.target.value })} style={{ width: 170 }}>
                {Object.entries(DIRECTION_NAMES).map(([dir, text]) => <option key={dir} value={dir}>{t(text)}</option>)}
              </select>
            </label>
          )}
          {hasColors && <label className="field-inline" title={t('How far a color may be off. Higher finds more.')}>{t('Color may differ by')} <NumberField min={2} max={160} value={sensor.tolerance} onCommit={(tolerance) => set({ tolerance }, `tol-${sensor.id}`)} style={{ width: 54 }} /></label>}
          {sensor.kind === 'picture' && <label className="field-inline">{t('at least')} <NumberField min={50} max={99} value={Math.round(sensor.min * 100)} onCommit={(n) => set({ min: n / 100 }, `min-${sensor.id}`)} style={{ width: 46 }} /> %</label>}
          {sensor.kind === 'copy' && <label className="field-inline" title={t('How large it is in the second place, compared with the first. 0 finds out by itself.')}>{t('Size')} <NumberField min={0} max={300} value={sensor.size} onCommit={(size) => set({ size }, `size-${sensor.id}`)} style={{ width: 54 }} /> %</label>}
          <span className="small muted">{sensor.area?.on ? t('Moves and grows with its panel') : t('Always at the same place in the window')}</span>
          {isNumber && sensor.area && sensor.colors.length > 0 && <Teach flow={flow} mode={mode} sensor={sensor} set={set} now={now} />}
        </fieldset>
      )}
      {problem && <p className="flow-problem">{problem}</p>}
    </div>
  );
}

const ValueNow = ({ now, isNumber = false }) => (
  <span className={`value-now num ${now && !now.seen ? 'unseen' : ''}`} title={now && !now.seen ? t('Not seen right now, so this is the last value') : undefined}>
    {!isNumber && now?.value !== null && now?.value !== undefined && <i style={{ width: `${Math.max(0, Math.min(100, now.value))}%` }} />}
    <b>{now ? (now.value === null ? t('not seen') : showValue(now.value)) : ''}</b>
  </span>
);

/** Numbers that the flow reads from the screen or calculates, with what they are right now */
export function FlowValues({ flow, mode, edit, pick, isLocked, state }) {
  const [isWatching, setIsWatching] = useState(false);
  const [watched, setWatched] = useState(null);
  const canWatch = !!flow.process || mode === 'mumu';
  useEffect(() => { setIsWatching(false); }, [flow.id]);

  const setUp = async (sensor) => {
    const done = await pick('pickSensor', { sensor });
    if (done) edit((f) => ({ ...f, sensors: f.sensors.map((s) => (s.id === sensor.id ? normalizeSensor({ ...s, ...done, id: s.id, name: s.name, kind: s.kind }) : s)) }));
  };
  const add = async (kind) => {
    const sensor = normalizeSensor({ kind, name: freeName(flow, KINDS[kind].first), dir: kind === 'bar' ? 'right' : 'up' });
    const done = await pick('pickSensor', { sensor });
    if (done) edit((f) => ({ ...f, sensors: [...f.sensors, normalizeSensor({ ...sensor, ...done, id: sensor.id, name: sensor.name, kind })] }));
  };
  const calculated = setNames(flow);
  const running = state?.values;
  const nowOf = (name) => (running && name in running ? { value: running[name], seen: true } : watched?.[name]);
  const readCount = flow.sensors.length;

  return (
    <section className="panel flow-values" id="flow-values">
      <div className="flow-tools">
        <h2>{t('Values from the screen')}</h2>
        {state?.fps > 0 && <span id="flow-fps" className="badge good num">{t('{0} looks a second', state.fps)}</span>}
        {(readCount > 0 || isWatching) && <button id="btn-watch" type="button" className={`btn ${isWatching ? 'on' : ''}`} aria-pressed={isWatching} disabled={!canWatch} onClick={() => setIsWatching((v) => !v)} title={t('Shows what the app sees and every value, as it changes')}><ScanEye size={14} /> {t('Watch')}</button>}
        {readCount < MAX_SENSORS && !isLocked && (
          <Menu id="btn-add-value" label={t('Add a value')} text={<><Plus size={13} /> {t('Add a value')}</>}>
            {Object.entries(KINDS).map(([kind, { name, Icon }]) => <button key={kind} type="button" data-kind={kind} onClick={() => add(kind)}><Icon size={14} /> {t(name)}</button>)}
          </Menu>
        )}
      </div>
      {readCount === 0 && !calculated.length && <p className="small muted values-empty">{t('For bars, positions and colors that checks and live control should use. Not needed for finding pictures.')}</p>}
      {isWatching && <LiveView flow={flow} mode={mode} isLiveControl={state?.fps > 0} onValues={setWatched} />}
      {flow.sensors.map((s) => <ValueRow key={s.id} flow={flow} sensor={s} mode={mode} now={nowOf(s.name)} edit={edit} onSetUp={setUp} isLocked={isLocked} />)}
      {calculated.length > 0 && (
        <p className="values-set small">{t('Calculated:')} {calculated.map((name) => <span key={name} data-value={name}>{name}{running && name in running ? <b className="num"> = {showValue(running[name])}</b> : ''}</span>)}</p>
      )}
    </section>
  );
}
