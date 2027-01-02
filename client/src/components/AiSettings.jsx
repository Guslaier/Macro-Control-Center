import React, { useEffect, useState } from 'react';
import { AlertTriangle, Copy, Download, GraduationCap, Plug } from 'lucide-react';
import { aiWindow } from '../services/aiTools.js';
import { askConfirm, toast } from '../services/uiBus.js';
import { t } from '../services/language.js';
import { Segmented, Switch } from './ui';
import { WindowPicker } from './WindowPicker';

const NAME = 'macro-control'; // of this app in the settings of an AI program
const api = () => window.electronAPI.mcp;

/** { isOn, isListening, error, url, token, lastUsedAt }, or null before the first answer */
export function useAiStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!window.electronAPI?.mcp) return undefined;
    api().status().then(setStatus).catch(() => {});
    return api().onStatus(setStatus);
  }, []);
  return status;
}

/** Whether the skill in the user's folders is from an older version, and the button that brings it up to date */
function useSkill() {
  const [state, setState] = useState({ isThere: false, isOld: false });
  const look = async () => setState((await api()?.skillState?.()) || { isThere: false, isOld: false });
  useEffect(() => { look(); }, []);
  const add = async () => {
    const { success, error } = await api().addSkill();
    toast(success ? 'success' : 'error', success ? t('Added. Start a new chat in the AI program, then it knows how to play.') : error);
    await look();
    window.dispatchEvent(new Event('skill-added'));
  };
  return { ...state, add, look };
}

/** Shown once after an update of the app, on every page. Nothing is written before the user presses the button. */
export function SkillNotice() {
  const { isOld, add, look } = useSkill();
  const [isHidden, setIsHidden] = useState(false);
  useEffect(() => {
    window.addEventListener('skill-added', look);
    return () => window.removeEventListener('skill-added', look);
  }, []);
  if (!isOld || isHidden) return null;
  return (
    <div id="skill-notice" className="notice skill-notice" role="status">
      <GraduationCap size={14} />
      <span>{t('The skill of your AI programs is from an older version of this app, so they do not know what is new.')}</span>
      <button id="btn-update-skill" type="button" className="btn primary" onClick={add}>{t('Update the skill')}</button>
      <button id="btn-skill-later" type="button" className="btn quiet" onClick={() => setIsHidden(true)}>{t('Later')}</button>
    </div>
  );
}

export function AiSettings({ Row }) {
  const status = useAiStatus();
  const skill = useSkill();
  const [target, setTarget] = useState(() => aiWindow.get());
  const [connecting, setConnecting] = useState(''); // the program
  if (!status) return null;

  const header = `Bearer ${status.token}`;
  // What most programs take, whoever makes them. The ones further down want it in their own way.
  const json = JSON.stringify({ mcpServers: { [NAME]: { type: 'http', url: status.url, headers: { Authorization: header } } } }, null, 2);
  const codexLines = [`[mcp_servers.${NAME}]`, `url = "${status.url}"`, `http_headers = { "Authorization" = "${header}" }`].join('\n');
  // Claude Code keeps an old entry, so after a new secret that one has to go first
  const claudeCommand = [
    ...(status.isRenewed ? [`claude mcp remove --scope user ${NAME}`] : []),
    `claude mcp add --scope user --transport http ${NAME} ${status.url} --header "Authorization: ${header}"`
  ].join('\n');
  const choose = (process) => {
    aiWindow.set(process);
    setTarget(aiWindow.get());
  };
  const chooseKind = (kind) => {
    if (kind === 'mumu') aiWindow.setMuMu();
    else aiWindow.set('');
    setTarget(aiWindow.get());
  };
  const copy = async (text, message) => {
    await navigator.clipboard.writeText(text);
    toast('success', message);
  };
  const connect = async (program, ask, message) => {
    setConnecting(program);
    try {
      const { success, error } = await ask();
      toast(success ? 'success' : 'error', success ? message : error);
    } finally {
      setConnecting('');
    }
  };
  const connectClaude = () => connect('claude', api().connectClaude, t('Connected. Start a new chat in Claude Code, then it can see this app.'));
  const connectAntigravity = () => connect('antigravity', api().connectAntigravity, t('Connected. Restart Antigravity and start a new chat, then it can see this app.'));
  const saveSkill = async () => {
    const url = URL.createObjectURL(new Blob([await api().skill()], { type: 'text/markdown' }));
    Object.assign(document.createElement('a'), { href: url, download: 'SKILL.md' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const newToken = async () => {
    const isSure = await askConfirm({ title: t('Make a new secret'), message: t('Programs that are connected now lose their access. Connect them again afterwards.'), confirmLabel: t('Make a new secret') });
    if (isSure) await api().newToken();
  };

  return (
    <section className="panel" id="ai-settings">
      <Row title={t('Let an AI on this PC help')} help={t('For AI programs of any company that know MCP. It can look at one window, build flows and macros, and ask for test runs. You allow every run that presses something.')}>
        <Switch id="switch-ai" checked={status.isOn} onChange={(isOn) => api().set(isOn)} label={t('Let an AI on this PC help')} />
      </Row>
      {status.isOn && (
        <>
          {!status.isListening && <div className="notice error"><AlertTriangle size={14} /> <span>{t('It could not start: {0}', status.error || '?')}</span></div>}
          <Row title={t('What it may see')} help={t('Only this. Its pictures go to the company behind the AI, so do not choose a window with anything private.')} wide>
            <Segmented id="select-ai-kind" label={t('What it may see')} value={target.isMuMu ? 'mumu' : 'window'} options={[['window', t('A window')], ['mumu', 'MuMu']]} onChange={chooseKind} />
            {!target.isMuMu && <WindowPicker id="select-ai-window" target={target} onChoose={choose} label={t('What it may see')} />}
          </Row>
          {!target.process && <div className="notice"><AlertTriangle size={14} /> <span>{t('Choose a window. Until then the AI sees nothing.')}</span></div>}
          <Row title={t('Connect an AI program')} help={t('Works with every program that knows MCP over HTTP, whichever company it is from. Most take this JSON in their MCP settings.')}>
            <button id="btn-copy-ai" type="button" className="btn primary" onClick={() => copy(json, t('Copied. Paste it into the MCP settings of the program.'))}><Copy size={13} /> {t('Copy JSON')}</button>
          </Row>
          <Row title={t('Address')} help={<code id="ai-address">{status.url}</code>}>
            <button id="btn-copy-address" type="button" className="btn" onClick={() => copy(status.url, t('Copied'))}><Copy size={13} /> {t('Copy')}</button>
          </Row>
          <Row title={t('Secret')} help={t('Goes into the header "Authorization: Bearer …". It is in everything you copy here, so do not show it to anyone.')}>
            <button id="btn-copy-secret" type="button" className="btn" onClick={() => copy(status.token, t('Copied'))}><Copy size={13} /> {t('Copy')}</button>
            <button id="btn-new-token" type="button" className="btn quiet" onClick={newToken}>{t('Make a new secret')}</button>
          </Row>
          <Row title={t('Connect with one press')} help={t('Adds this app to the settings of that program, for all folders. Press it again after a new secret.')}>
            <button id="btn-connect-claude" type="button" className="btn" disabled={Boolean(connecting)} onClick={connectClaude}><Plug size={13} /> {connecting === 'claude' ? t('Connecting…') : 'Claude Code'}</button>
            <button id="btn-connect-antigravity" type="button" className="btn" disabled={Boolean(connecting)} onClick={connectAntigravity}><Plug size={13} /> {connecting === 'antigravity' ? t('Connecting…') : 'Antigravity'}</button>
          </Row>
          <Row title={t('To paste yourself')} help={t('Claude Code: a command for the terminal. Codex: lines for the end of its config.toml.')}>
            <button id="btn-copy-claude" type="button" className="btn" onClick={() => copy(claudeCommand, t('Copied. Run it once in a terminal.'))}><Copy size={13} /> {t('Claude Code command')}</button>
            <button id="btn-copy-codex" type="button" className="btn" onClick={() => copy(codexLines, t('Copied. Paste it into config.toml.'))}><Copy size={13} /> Codex</button>
          </Row>
          <Row title={t('Teach it to play')} help={t('A skill: how to play with this app, step by step. Codex, Claude Code, Antigravity and others find it by themselves in your user folder. For any other program save the file and add it there.')}>
            {skill.isThere && <span id="skill-state" className={`badge ${skill.isOld ? 'warn' : 'good'}`}>{skill.isOld ? t('Older than the app') : t('Up to date')}</span>}
            <button id="btn-add-skill" type="button" className={`btn ${skill.isOld ? 'primary' : ''}`} onClick={skill.add}><GraduationCap size={13} /> {skill.isOld ? t('Update the skill') : t('Add the skill')}</button>
            <button id="btn-save-skill" type="button" className="btn" onClick={saveSkill}><Download size={13} /> {t('Save as a file')}</button>
          </Row>
          <Row title={t('Last used')}>
            <span id="ai-last-used" className="badge">{status.lastUsedAt ? new Date(status.lastUsedAt).toLocaleTimeString() : t('Not yet')}</span>
          </Row>
        </>
      )}
    </section>
  );
}
