import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Camera, ChevronLeft, ChevronRight, Eye, Pause, Pin, PinOff, Play, RefreshCw, Trash2, X } from 'lucide-react';
import { analyzeFlow, counterNames, sensorProblem, toSensors } from '../services/flowModel.js';
import { tryOnRecording } from '../services/replay.js';
import { showValue } from '../services/formula.js';
import { modeInfo } from '../services/inputMode.js';
import { ask } from '../services/liveControl.js';
import { formatClock } from '../services/macroModel.js';
import { eventText, heldName, heldSpans, lastBefore, linesOf, stretches } from '../services/recordings.js';
import { toast } from '../services/uiBus.js';
import { t, useLanguage } from '../services/language.js';

const MAX_IMAGES_KEPT = 80;
const MEASURE_AT_ONCE = 20;
const LANE = { w: 1000, h: 46, top: 4, bottom: 4 };
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const tryAsk = async (...args) => {
  try { return await ask(...args); } catch (err) {
    toast('error', err.message);
    return null;
  }
};

const yOf = (v) => LANE.top + (1 - Math.max(0, Math.min(100, v)) / 100) * (LANE.h - LANE.top - LANE.bottom);

/** One value over time. What is read is 0 to 100, so the lanes have the same scale. Only a number has its own. */
function Lane({ name, points, again, end, at, onSeek, onHover, isNumber = false }) {
  const [low, high] = useMemo(() => {
    const all = isNumber ? [...(points || []), ...(again || [])].map((p) => p.v).filter((v) => v !== null) : [];
    return all.length ? [Math.min(...all), Math.max(...all)] : [0, 100];
  }, [points, again, isNumber]);
  const yOfValue = (v) => yOf(isNumber ? (high > low ? ((v - low) / (high - low)) * 100 : 50) : v);
  const draw = (list) => stretches(list).map((part) => part.map((p, i) => `${i ? 'L' : 'M'}${((p.t / end) * LANE.w).toFixed(1)} ${yOfValue(p.v).toFixed(1)}`).join('') + (part.length === 1 ? 'h3' : '')).join('');
  const line = useMemo(() => draw(points || []), [points, end]);
  const second = useMemo(() => draw(again || []), [again, end]);
  const now = points && lastBefore(points, at);
  const nowAgain = again && lastBefore(again, at);
  const timeAt = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(end, ((e.clientX - box.left) / box.width) * end));
  };
  return (
    <div className="rec-lane" data-lane={name}>
      <span className="rec-lane-name"><span className="ellipsis">{name}</span> <b className="num">{now ? (now.v === null ? t('not seen') : showValue(now.v)) : ''}</b>{nowAgain && <b className="num again"><i /> {nowAgain.v === null ? t('not seen') : showValue(nowAgain.v)}</b>}</span>
      <svg
        viewBox={`0 0 ${LANE.w} ${LANE.h}`} preserveAspectRatio="none" role="img" aria-label={t('{0} over time', name)}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(timeAt(e)); }}
        onPointerMove={(e) => (e.buttons & 1 ? onSeek(timeAt(e)) : onHover(timeAt(e)))}
        onPointerLeave={() => onHover(null)}
      >
        {[0, 50, 100].map((v) => <line key={v} className="grid" x1="0" x2={LANE.w} y1={yOf(v)} y2={yOf(v)} />)}
        {line && <path className="was" d={line} />}
        {second && <path className="is" d={second} />}
        <line className="playhead" x1={(at / end) * LANE.w} x2={(at / end) * LANE.w} y1="0" y2={LANE.h} />
      </svg>
    </div>
  );
}

function HeldLane({ name, spans, end, at }) {
  return (
    <div className="rec-lane held" data-lane={name}>
      <span className="rec-lane-name"><span className="ellipsis">{t('{0} held', name)}</span></span>
      <svg viewBox={`0 0 ${LANE.w} 12`} preserveAspectRatio="none" role="img" aria-label={t('When {0} was held', name)}>
        {spans.map(([from, to]) => <rect key={from} x={(from / end) * LANE.w} y="2" width={Math.max(1.5, ((to - from) / end) * LANE.w)} height="8" />)}
        <line className="playhead" x1={(at / end) * LANE.w} x2={(at / end) * LANE.w} y1="0" y2="12" />
      </svg>
    </div>
  );
}

/** The moments at which something was pressed */
function PressLane({ name, presses, end, at, onSeek, isNew = false }) {
  return (
    <div className={`rec-lane presses ${isNew ? 'again' : ''}`} data-lane={isNew ? 'would' : 'did'} data-count={presses.length}>
      <span className="rec-lane-name"><span className="ellipsis">{name}</span> <b className="num">{presses.length}</b></span>
      <svg viewBox={`0 0 ${LANE.w} 12`} preserveAspectRatio="none" role="img" aria-label={name}>
        {presses.map((p, i) => <rect key={i} x={(p.t / end) * LANE.w} y="1" width="4" height="10" onClick={() => onSeek(p.t)}><title>{`${seconds(p.t)} ${p.text}`}</title></rect>)}
        <line className="playhead" x1={(at / end) * LANE.w} x2={(at / end) * LANE.w} y1="0" y2="12" />
      </svg>
    </div>
  );
}

/** One recorded run: its pictures, values and events, and what the flow would read from them now */
function Recording({ id, flow, profiles, onClose }) {
  const [data, setData] = useState(null);
  const [at, setAt] = useState(0);
  const [hoverAt, setHoverAt] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [image, setImage] = useState(null);
  const [again, setAgain] = useState(null);      // { rows: Map(ms -> values) } read with today's settings
  const [progress, setProgress] = useState(null);
  const [tried, setTried] = useState(null);      // what the flow as it is now would have done
  const [tryProgress, setTryProgress] = useState(null);
  const images = useRef(new Map());
  const isOpen = useRef(true);
  useLanguage();

  useEffect(() => {
    isOpen.current = true;
    tryAsk('recGet', id).then((d) => (d ? isOpen.current && setData(d) : onClose()));
    return () => { isOpen.current = false; };
  }, [id]);

  const end = useMemo(() => (data ? Math.max(1000, data.pictures.at(-1) || 0, data.values.at(-1)?.t || 0, data.events.at(-1)?.t || 0) : 1000), [data]);
  const lines = useMemo(() => (data ? linesOf(data.values) : new Map()), [data]);
  const held = useMemo(() => (data ? heldSpans(data.values) : new Map()), [data]);
  const linesAgain = useMemo(() => (again ? linesOf([...again].map(([ms, values]) => ({
    t: ms, v: Object.fromEntries(Object.entries(values).map(([n, r]) => [n, r.value])), seen: Object.keys(values).filter((n) => values[n].seen)
  }))) : new Map()), [again]);

  const shownMs = data?.pictures.length ? lastBefore(data.pictures, at, (ms) => ms) ?? data.pictures[0] : null;
  useEffect(() => {
    if (shownMs === null) return undefined;
    let isCurrent = true;
    const cache = images.current;
    (async () => {
      if (!cache.has(shownMs)) {
        const picture = await tryAsk('recPicture', { id, ms: shownMs });
        if (!picture) return;
        cache.set(shownMs, picture);
        if (cache.size > MAX_IMAGES_KEPT) cache.delete(cache.keys().next().value);
      }
      if (isCurrent) setImage(cache.get(shownMs));
    })();
    return () => { isCurrent = false; };
  }, [shownMs, id]);

  useEffect(() => {
    if (!isPlaying) return undefined;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = now - last;
      last = now;
      setAt((v) => Math.min(end, v + passed));
    }, 60);
    return () => clearInterval(timer);
  }, [isPlaying, end]);
  useEffect(() => { if (isPlaying && at >= end) setIsPlaying(false); }, [isPlaying, at, end]);

  if (!data) return <p className="small muted rec-empty">{t('Loading…')}</p>;
  const { meta, pictures, events } = data;
  const seek = (ms) => {
    setIsPlaying(false);
    setAt(Math.round(ms));
  };
  const step = (by) => seek(pictures[Math.max(0, Math.min(pictures.length - 1, pictures.indexOf(shownMs) + by))]);

  const readAgain = async () => {
    const sensors = toSensors(flow, flow.sensors.filter((s) => !sensorProblem(flow, s)).map((s) => s.name));
    const rows = new Map();
    for (let i = 0; i < pictures.length && isOpen.current; i += MEASURE_AT_ONCE) {
      setProgress(Math.round((i / pictures.length) * 100));
      const part = pictures.slice(i, i + MEASURE_AT_ONCE);
      const answer = await tryAsk('recMeasure', { id, pictures: part, sensors });
      if (!answer) break;
      answer.forEach((row, n) => rows.set(part[n], row.values));
    }
    if (!isOpen.current) return;
    setProgress(null);
    setAgain(rows.size ? rows : null);
  };
  const tryFlow = async () => {
    const problem = analyzeFlow(flow, { profiles, mode: meta.mode })[0];
    if (problem) {
      toast('error', problem.text);
      return;
    }
    setTryProgress(0);
    try {
      const [size] = await ask('recMeasure', { id, pictures: [pictures[0]], sensors: [] });
      const result = await tryOnRecording(flow, { pictures, events, values: data.values, recordedFlow: meta.flow, size }, {
        profiles,
        measure: (part, sensors, checks) => ask('recMeasure', { id, pictures: part, sensors, checks }),
        isOver: () => !isOpen.current,
        onProgress: (share) => { if (isOpen.current) setTryProgress(Math.round(share * 100)); }
      });
      if (isOpen.current) setTried(result);
    } catch (err) {
      if (isOpen.current) toast('error', err.message);
    }
    if (isOpen.current) setTryProgress(null);
  };
  const shownAgain = again?.get(shownMs);
  const names = [...new Set([...lines.keys(), ...linesAgain.keys()])];
  const time = hoverAt ?? at;
  const lastEvent = lastBefore(events, at);

  return (
    <div className="rec-open" id="recording">
      <div className="rec-picture">
        {image ? <img src={image} alt={t('The window after {0}', seconds(shownMs))} /> : <p className="small muted rec-empty">{pictures.length ? t('Loading…') : t('There are no pictures in this recording.')}</p>}
        {image && shownAgain && <Marks values={shownAgain} image={image} />}
      </div>
      <div className="rec-controls">
        <button id="btn-rec-play" type="button" className="btn icon" onClick={() => { if (at >= end) setAt(0); setIsPlaying((v) => !v); }} aria-label={isPlaying ? t('Pause') : t('Play')} title={isPlaying ? t('Pause') : t('Play')}>{isPlaying ? <Pause size={14} /> : <Play size={14} />}</button>
        <button type="button" className="btn quiet icon" disabled={!pictures.length} onClick={() => step(-1)} aria-label={t('Previous picture')} title={t('Previous picture')}><ChevronLeft size={15} /></button>
        <button type="button" className="btn quiet icon" disabled={!pictures.length} onClick={() => step(1)} aria-label={t('Next picture')} title={t('Next picture')}><ChevronRight size={15} /></button>
        <input id="rec-slider" type="range" min="0" max={end} step="10" value={at} onChange={(e) => seek(Number(e.target.value))} aria-label={t('Time')} />
        <span className="num small">{seconds(at)} / {seconds(end)}</span>
        <button id="btn-rec-close" type="button" className="btn quiet icon" onClick={onClose} aria-label={t('Close')} title={t('Close')}><X size={15} /></button>
      </div>

      {(names.length > 0 || flow.sensors.length > 0 || pictures.length > 0) && (
        <div className="rec-tools">
          {linesAgain.size > 0 && <span className="rec-legend small"><span><i className="was" /> {t('during the run')}</span><span><i className="is" /> {t('read again')}</span></span>}
          <span className="spacer" />
          {pictures.length > 0 && <button id="btn-rec-try" type="button" className="btn" disabled={tryProgress !== null} onClick={tryFlow} title={t('Shows what the flow, as it is now, would have done with these pictures. Nothing is pressed.')}><Eye size={13} /> {tryProgress === null ? t('Try the flow on these pictures') : `${tryProgress}%`}</button>}
          {flow.sensors.length > 0 && pictures.length > 0 && <button id="btn-rec-again" type="button" className="btn" disabled={progress !== null} onClick={readAgain} title={t('Reads these pictures once more with the values as they are set up now')}><RefreshCw size={13} className={progress === null ? '' : 'spin'} /> {progress === null ? t('Read again with the present settings') : `${progress}%`}</button>}
        </div>
      )}
      <div className="rec-lanes">
        {tried && <PressLane name={t('pressed then')} presses={tried.recorded} end={end} at={time} onSeek={seek} />}
        {tried && <PressLane name={t('would press now')} presses={tried.presses} end={end} at={time} onSeek={seek} isNew />}
        {names.map((name) => <Lane key={name} name={name} isNumber={[...flow.sensors, ...(meta.flow?.sensors || [])].some((s) => s.name === name && s.kind === 'number')} points={lines.get(name)} again={linesAgain.get(name)} end={end} at={time} onSeek={seek} onHover={setHoverAt} />)}
        {[...held].map(([code, spans]) => <HeldLane key={code} name={heldName(code)} spans={spans} end={end} at={time} />)}
      </div>

      {tried && (
        <div id="rec-tried" className="rec-tried">
          <p className="small"><strong>{t('The flow as it is now')}</strong> {tried.text} {Object.entries(tried.values).filter(([name]) => counterNames(flow).includes(name)).map(([name, v]) => `${name} = ${showValue(v)}`).join(', ')}</p>
          <p className="small muted">{t('The pictures show what the run did then. Once the flow does something else, what follows means little.')}</p>
          <div className="log-lines rec-events">
            {tried.lines.map((e, i) => <button key={i} type="button" className={`flow-line ${e.type}`} onClick={() => seek(e.t)}><span className="time">{seconds(e.t)}</span><span>{e.text}</span></button>)}
          </div>
        </div>
      )}
      {events.length > 0 && (
        <div className="log-lines rec-events">
          {events.map((e, i) => (
            <button key={i} type="button" className={`flow-line ${e.type} ${e === lastEvent ? 'current' : ''}`} onClick={() => seek(e.t)}><span className="time">{seconds(e.t)}</span><span>{eventText(e)}</span></button>
          ))}
        </div>
      )}
      <p className="small muted rec-foot">{t(modeInfo(meta.mode).name)}{meta.result ? ` · ${meta.result}` : ''}</p>
    </div>
  );
}

/** Where each value was read in this picture */
function Marks({ values, image }) {
  const [size, setSize] = useState(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setSize({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = image;
  }, [image]);
  if (!size) return null;
  const line = Math.max(1, size.w / 500);
  return (
    <svg className="marks" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
      {Object.entries(values).map(([name, v]) => (
        <g key={name}>
          {v.area && <rect x={v.area.x} y={v.area.y} width={v.area.w} height={v.area.h} fill="none" stroke={v.seen ? '#56c990' : '#efb955'} strokeWidth={line} />}
          {v.hit && <rect x={v.hit.x} y={v.hit.y} width={v.hit.w} height={v.hit.h} fill="none" stroke="#8fb3ff" strokeWidth={line} />}
        </g>
      ))}
    </svg>
  );
}

const when = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The recorded runs of this flow, newest first */
export function Recordings({ flow, profiles, isRunning, clips = 0 }) {
  const [list, setList] = useState([]);
  const [openId, setOpenId] = useState(null);
  const refresh = async () => setList(((await tryAsk('recList')) || []).filter((r) => r.flowId === flow.id && !r.isRunning));
  useEffect(() => {
    if (!isRunning || clips) refresh();
  }, [flow.id, isRunning, clips]);
  useEffect(() => { setOpenId(null); }, [flow.id]);
  if (list.length === 0) return null;

  const keep = async (r) => { if (await tryAsk('recKeep', { id: r.id, isKept: !r.isKept })) refresh(); };
  const remove = async (r) => {
    if (openId === r.id) setOpenId(null);
    if (await tryAsk('recRemove', r.id)) refresh();
  };
  return (
    <section className="panel recordings" id="recordings">
      <div className="panel-head">
        <h2>{t('Recorded runs')}</h2>
        <span className="small muted">{t('On this PC only. Old ones are deleted by themselves.')}</span>
      </div>
      {list.map((r) => (
        <React.Fragment key={r.id}>
          <div className={`macro-row rec-row ${openId === r.id ? 'selected' : ''}`} data-recording={r.id}>
            <button type="button" className="macro-pick" aria-expanded={openId === r.id} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
              {r.kind === 'clip' && <Camera size={14} className="flow-icon" aria-label={t('The last half minute')} />}
              {r.by === 'ai' && <Bot size={14} className="flow-icon" aria-label={t('Started by the AI')} />}
              <span className="macro-name num">{when(r.startedAt)}</span>
              <span className={`small ellipsis ${r.isOk === false ? 'bad' : 'muted'}`}>{r.result}</span>
              <span className="macro-meta num">{r.endedAt ? formatClock(r.endedAt - r.startedAt) : ''}{r.bytes ? ` · ${(r.bytes / 1e6).toFixed(r.bytes < 1e7 ? 1 : 0)} MB` : ''}</span>
            </button>
            <button type="button" className={`btn quiet icon ${r.isKept ? 'on' : ''}`} data-action="keep" aria-pressed={!!r.isKept} onClick={() => keep(r)} title={r.isKept ? t('Kept. Press to let it be deleted again.') : t('Keep this one')} aria-label={r.isKept ? t('Kept. Press to let it be deleted again.') : t('Keep this one')}>{r.isKept ? <PinOff size={13} /> : <Pin size={13} />}</button>
            <button type="button" className="btn quiet icon" data-action="delete" onClick={() => remove(r)} title={t('Delete')} aria-label={t('Delete this recording')}><Trash2 size={13} /></button>
          </div>
          {openId === r.id && <Recording id={r.id} flow={flow} profiles={profiles} onClose={() => setOpenId(null)} />}
        </React.Fragment>
      ))}
    </section>
  );
}
