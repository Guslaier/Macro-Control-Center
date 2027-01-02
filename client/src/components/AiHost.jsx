import React, { useEffect, useRef, useState } from 'react';
import { Bot } from 'lucide-react';
import { aiRun, createAiTools } from '../services/aiTools.js';
import { createPass, isLeftAlone } from '../services/aiPass.js';
import { INPUT_MODES, isHiddenMode, modeInfo } from '../services/inputMode.js';
import { toast } from '../services/uiBus.js';
import { t } from '../services/language.js';

const ANSWER_MS = 120000; // without an answer the run is not allowed
const COUNTDOWN_S = 3;    // to let go of the real mouse and keyboard
const PRESSES = new Set(['run_flow', 'act', 'test_input', 'run_result', 'stop']);
const api = () => window.electronAPI.mcp;
const cursor = async () => (await window.electronAPI.flow.cursor().catch(() => null))?.result || null;

/** Answers what an AI asks for. Before anything is pressed the user is asked here, unless they allowed it for an hour. */
export function AiHost(props) {
  const [question, setQuestion] = useState(null); // { kind, name, why, seconds, wanted, process, isMuMu }
  const [mode, setMode] = useState('board');
  const [count, setCount] = useState(0);
  const app = useRef(props);
  app.current = props;
  const resolveRef = useRef(null);
  const pass = useRef(null);
  pass.current ??= createPass();
  const [minutesLeft, setMinutesLeft] = useState(0); // of the pass
  const left = useRef(null); // where the AI left the real mouse, and when
  const showPass = () => setMinutesLeft(pass.current.minutesLeft());
  const endPass = () => {
    pass.current.end();
    showPass();
  };

  const answer = (result) => {
    resolveRef.current?.(result);
    resolveRef.current = null;
    setQuestion(null);
    setCount(0);
  };
  /** A no also takes back what was allowed for an hour */
  const refuse = () => {
    endPass();
    answer(null);
  };

  useEffect(() => {
    const tools = createAiTools({
      getApp: () => app.current,
      askRun: (q) => new Promise(async (resolve) => {
        const isAway = left.current && pass.current.modeFor(q) && isLeftAlone(left.current, await cursor());
        resolveRef.current = resolve;
        const allowed = pass.current.modeFor(q); // it may have been taken back just now
        showPass();
        if (allowed && (isHiddenMode(allowed) || isAway)) {
          answer({ mode: allowed });
          return;
        }
        setMode(allowed || (q.isMuMu ? 'mumu' : q.mode === 'mumu' ? 'window' : q.mode));
        setQuestion(q);
        if (allowed) setCount(COUNTDOWN_S); // time to let go of the mouse, or to say no
        api().callForUser();
      })
    });
    aiRun.current = tools;
    aiRun.endPass = endPass;
    const unsubs = [
      api().onCall(async ({ id, name, args }) => {
        const result = await tools.call(name, args);
        if (PRESSES.has(name)) {
          const spot = pass.current.current() && await cursor();
          left.current = spot ? { at: Date.now(), x: spot.x, y: spot.y } : null;
        }
        api().answer(id, result);
        if (name === 'save_flow' && !result.isError) toast('info', t('The AI saved a flow: {0}', JSON.parse(result.content[0].text).name));
        if (name === 'save_macro' && !result.isError) toast('info', t('The AI saved a macro: {0}', JSON.parse(result.content[0].text).name));
      }),
      // The stop key also says no
      window.electronAPI.onShortcut(({ action }) => { if (action === 'EMERGENCY_STOP') refuse(); }),
      api().onStatus((status) => { if (!status.isListening) endPass(); })
    ];
    return () => {
      unsubs.forEach((unsub) => unsub());
      answer(null);
    };
  }, []);

  useEffect(() => {
    if (!question) return undefined;
    const timer = setTimeout(() => answer(null), ANSWER_MS);
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      refuse();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, [question]);

  useEffect(() => {
    if (!count) return undefined;
    const timer = setTimeout(() => (count === 1 ? answer({ mode }) : setCount(count - 1)), 1000);
    return () => clearTimeout(timer);
  }, [count]);

  useEffect(() => {
    if (!minutesLeft) return undefined;
    const timer = setInterval(showPass, 10000);
    return () => clearInterval(timer);
  }, [minutesLeft > 0]);

  const bar = minutesLeft > 0 && (
    <div id="ai-pass" className="ai-pass" role="status">
      <Bot size={14} />
      <span>{t('The AI may run tests without asking, for {0} more minutes.', minutesLeft)}</span>
      <button id="btn-ai-pass-end" type="button" className="btn" onClick={endPass}>{t('Ask again')}</button>
    </div>
  );
  if (!question) return bar || null;
  const { kind, name, why, seconds, wanted, process, isMuMu } = question;
  const usesRealMouse = !isHiddenMode(mode);
  const modes = INPUT_MODES.filter((m) => (isMuMu ? m.id === 'mumu' : m.id !== 'mumu'));
  const allow = () => (usesRealMouse ? setCount(COUNTDOWN_S) : answer({ mode }));
  const allowForAnHour = () => {
    pass.current.give({ process, isMuMu, mode });
    showPass();
    allow();
  };

  return (
    <>
    {bar}
    <div className="modal-backdrop">
      <div id="ai-question" className="modal-box ai-question" role="alertdialog" aria-modal="true" aria-label={t('The AI asks for a test run')}>
        <h2><Bot size={17} /> {t('The AI asks for a test run')}</h2>
        {count > 0 ? (
          <>
            <p>{kind === 'flow' ? `"${name}"` : name}{why ? `: ${why}` : ''}</p>
            <p id="ai-countdown" className="ai-countdown" role="status">{t('Let go of the mouse and keyboard. It starts in {0}.', count)}</p>
          </>
        ) : (
          <>
            <p>{kind === 'act' ? t('It wants to do this in {0} now, for at most {1} seconds: {2}', process, seconds, name) : kind === 'input' ? t('It wants to press {0} once in {1} and see whether anything happens.', name, process) : t('It wants to run the flow "{0}" in {1} for at most {2} seconds.', name, process, seconds)}</p>
            {why && <p className="ai-why">{t('The AI writes: "{0}"', why)}</p>}
            <label className="field">
              <span>{t('What presses the keys')}</span>
              <select id="select-ai-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                {modes.map((m) => <option key={m.id} value={m.id}>{t(m.name)}</option>)}
              </select>
            </label>
            {wanted && wanted === mode && <p id="ai-wanted" className="small">{t('The AI asks for this way of pressing. You can choose another one.')}</p>}
            <p className="small muted">{usesRealMouse ? t('This uses the real mouse and keyboard, so leave them alone until it is over.') : t(modeInfo(mode).help)} {t('The run is recorded. The stop key ends it at any time.')}</p>
            <p className="small muted">{t('"For 1 hour" counts for this window and this way of pressing. The stop key also takes it back.')}</p>
          </>
        )}
        <div className="modal-actions">
          <button id="btn-ai-deny" type="button" className="btn" onClick={refuse}>{t('Not now')}</button>
          {count === 0 && <button id="btn-ai-allow-hour" type="button" className="btn" onClick={allowForAnHour}>{t('Allow for 1 hour')}</button>}
          {count === 0 && <button id="btn-ai-allow" type="button" className="btn primary" onClick={allow}>{t('Allow this run')}</button>}
        </div>
      </div>
    </div>
    </>
  );
}
