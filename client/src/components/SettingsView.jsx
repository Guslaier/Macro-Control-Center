import React, { useState, useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  shortcutSettings, shortcutFromEvent, shortcutProblem, suspendGlobalShortcuts, DEFAULT_SHORTCUTS, SHORTCUT_LABELS
} from '../services/shortcutSettings.js';
import { serialManager } from '../services/serialManager.js';
import { INPUT_MODES, MUMU_PLAYER_KEY, isHiddenMode, modeInfo } from '../services/inputMode.js';
import { focusGuardService } from '../services/focusGuardService.js';
import { storage } from '../services/storage.js';
import { alertAtEnd, alertSound, showAlert } from '../services/alerts.js';
import { tryWindow } from '../services/windowTest.js';
import { toast } from '../services/uiBus.js';
import { UI_SCALES, setUiScale, useUiScale } from '../services/uiScale.js';
import { NumberField } from './NumberField';
import { FileButton, Segmented, Switch } from './ui';
import { WindowPicker } from './WindowPicker';
import { AiSettings } from './AiSettings';
import { LANGUAGES, setLanguage, t, useLanguage } from '../services/language.js';

const CUSTOM_PORT = '__custom__';
const HOTKEY_HELP = {
  toggleRun: 'Starts what is chosen on the Run page, or stops it. Works the same on every page.',
  togglePause: 'Pauses the macro and carries on from the same step.',
  emergencyStop: 'Stops at once and lets go of every key.',
  saveClip: 'While a flow runs: saves how the last 30 seconds looked, to find out what went wrong.'
};
const SCALE_OPTIONS = UI_SCALES.map((s) => [s, `${Math.round(s * 100)}%`]);

function Row({ title, help, children, wide }) {
  return (
    <div className="row">
      <div className="row-text"><strong>{title}</strong>{help && <p>{help}</p>}</div>
      {children && <div className={`row-control ${wide ? 'wide' : ''}`}>{children}</div>}
    </div>
  );
}

function ModeSettings({ mode, isRunning, onChange }) {
  const [isBusy, setIsBusy] = useState(false);
  const choose = async (id) => {
    if (id === mode || isBusy) return;
    if (isRunning) {
      toast('warning', t('Stop what is running before changing this.'));
      return;
    }
    setIsBusy(true);
    await onChange(id);
    setIsBusy(false);
  };
  return (
    <section className="panel macro-list" id="mode-list" role="radiogroup" aria-label={t('What presses the keys')}>
      {INPUT_MODES.map((m) => (
        <div key={m.id} className={`macro-row mode-row ${m.id === mode ? 'selected' : ''}`}>
          <button id={`mode-${m.id}`} type="button" role="radio" aria-checked={m.id === mode} className="macro-pick" onClick={() => choose(m.id)}>
            <i className="macro-dot" />
            <span className="mode-text"><strong>{t(m.name)}</strong><span>{t(m.help)}</span></span>
          </button>
        </div>
      ))}
    </section>
  );
}

const ReleaseRow = ({ connection }) => (
  <Row title={t('A key seems stuck')} help={t('Lets go of every key and button that is still held.')}>
    <button id="btn-unstick" type="button" className="btn" disabled={!connection.isReady} onClick={() => serialManager.unstickKeys()}>{t('Release all keys')}</button>
  </Row>
);

function BackgroundSettings({ connection, isRunning }) {
  const [trying, setTrying] = useState('');
  const process = connection.windowTarget;
  const tryOut = async (kind) => {
    setTrying(kind);
    try {
      const works = await tryWindow(process, kind);
      if (works) toast('success', t('{0} reacted to the {1}. This mode should work with it.', process, t(kind)));
      else if (works === false) toast('warning', t('Nothing changed in {0}. If you saw nothing either, it does not accept this mode. Use the board or "This PC" for it.', process));
    } catch (err) {
      toast('error', err.message);
    }
    setTrying('');
  };
  const isLocked = isRunning || trying !== '' || !connection.isReady;
  return (
    <section className="panel">
      <Row title={t('Window for macros')} help={t('Other windows may cover it, but it must not be minimized. A flow has its own window, chosen on the Flow page.')} wide>
        <WindowPicker id="select-window-target" target={{ process }} disabled={isLocked} onChoose={(p) => serialManager.setWindowTarget(p)} />
      </Row>
      <Row title={t('Does this program accept it?')} help={t('Click: choose a spot where a click shows something. Key: types the letter a.')}>
        <button id="btn-try-click" type="button" className="btn" disabled={isLocked || !process} onClick={() => tryOut('click')}>{trying === 'click' ? t('Trying') : t('Try a click')}</button>
        <button id="btn-try-key" type="button" className="btn" disabled={isLocked || !process} onClick={() => tryOut('key')}>{trying === 'key' ? t('Trying') : t('Try a key')}</button>
      </Row>
      <ReleaseRow connection={connection} />
    </section>
  );
}

function MuMuSettings({ connection, isRunning }) {
  const [state, setState] = useState(null); // { isInstalled, players, current }
  const [isLooking, setIsLooking] = useState(false);
  const look = async () => {
    setIsLooking(true);
    setState(await window.electronAPI.listMuMu().catch(() => ({ isInstalled: false, players: [], current: null })));
    setIsLooking(false);
  };
  useEffect(() => { look(); }, []);
  const choose = (index) => {
    storage.setItem(MUMU_PLAYER_KEY, index);
    look();
  };

  const player = state?.current;
  const [title, help] = !state ? [t('Looking for MuMu'), '']
    : !state.isInstalled ? [t('MuMu is not installed'), t('Install the MuMu player, then look again.')]
      : player?.isRunning ? [t('MuMu is open'), t('It may be covered or minimized while a macro or flow works in it.')]
        : [t('MuMu is not open'), t('Start the MuMu player, then look again.')];
  return (
    <section className="panel">
      <Row title={title} help={help} wide={state?.players.length > 1}>
        {state?.players.length > 1 && (
          <select id="select-mumu-player" value={player?.index ?? ''} disabled={isRunning} aria-label={t('MuMu player')} onChange={(e) => choose(e.target.value)}>
            {state.players.map((p) => <option key={p.index} value={p.index}>{p.name}{p.isRunning ? '' : ` ${t('(not open)')}`}</option>)}
          </select>
        )}
        <span id="mumu-state" className={`badge ${player?.isRunning ? 'good' : ''}`}>{player?.isRunning ? t('Open') : t('Not open')}</span>
        <button id="btn-find-mumu" type="button" className="btn icon" onClick={look} disabled={isLooking} aria-label={t('Look for MuMu again')} title={t('Look for MuMu again')}><RefreshCw size={14} className={isLooking ? 'spin' : ''} /></button>
      </Row>
      <Row title={t('Pictures and clicks')} help={t('Capture the pictures of a flow while this mode is on, because they have to come from MuMu itself. A click is a tap, scrolling is a swipe, and Esc is the back button. There is no right click.')} />
      <ReleaseRow connection={connection} />
    </section>
  );
}

function BoardSettings({ connection, telemetry, onConnect, onDisconnect }) {
  const [ports, setPorts] = useState([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isCustom, setIsCustom] = useState(false);
  const [customPort, setCustomPort] = useState('');

  const port = connection.port;
  const choosePort = (name) => serialManager.setTargetPort(name);
  const suggested = ports.find((p) => p.isRecommended);
  const details = ports.find((p) => p.name === port);

  const scan = async () => {
    setIsScanning(true);
    const list = await serialManager.listAvailablePorts().catch(() => []);
    setPorts(list);
    // Only suggest a port when none was chosen. A saved port may just be unplugged right now.
    const best = list.find((p) => p.isRecommended);
    if (!serialManager.targetPort && best && !isCustom) choosePort(best.name);
    setIsScanning(false);
  };
  useEffect(() => { scan(); }, []);

  const connect = async () => {
    setIsConnecting(true);
    await onConnect(port);
    setIsConnecting(false);
  };

  const status = connection.isReady ? t('Connected on {0}', port)
    : connection.isConnected ? t('The board is starting')
      : connection.isReconnecting ? t('Looking for {0}', port || t('the board')) : t('Not connected');

  return (
    <section className="panel">
      <Row title={status} help={connection.isReady ? <>{t('Firmware')} <span id="firmware-version">{connection.limits.fw || t('Original (update available)')}</span>{t('. Holds up to')} {connection.limits.maxSteps} {t('steps or')} {connection.limits.rx} {t('bytes.')}</> : t('It connects by itself when you plug in the USB cable.')}>
        {connection.isConnected
          ? <button id="btn-disconnect-usb-hardware" type="button" className="btn" onClick={onDisconnect}>{t('Disconnect')}</button>
          : <button id="btn-connect-usb-hardware" type="button" className="btn primary" onClick={connect} disabled={isConnecting || !port}>{isConnecting ? t('Connecting') : t('Connect')}</button>}
      </Row>
      <Row title={t('USB port')} help={details ? details.badge : t('Usually found automatically.')} wide>
        {isCustom && (
          <input type="text" placeholder="COM8" value={customPort} autoFocus aria-label={t('Port name')} onChange={(e) => {
            const name = e.target.value.trim().toUpperCase();
            setCustomPort(name);
            choosePort(name);
          }} />
        )}
        <select id="select-system-com-port" value={isCustom ? CUSTOM_PORT : port} aria-label={t('USB port')} onChange={(e) => {
          setIsCustom(e.target.value === CUSTOM_PORT);
          if (e.target.value !== CUSTOM_PORT) choosePort(e.target.value);
        }}>
          {!isCustom && !details && <option value={port}>{port ? t('{0} (not plugged in)', port) : t('Choose a port')}</option>}
          {ports.map((p) => <option key={p.name} value={p.name}>{p.friendlyName?.includes(p.name) ? p.friendlyName : `${p.friendlyName} (${p.name})`}{p.isRecommended ? ', ESP32' : ''}</option>)}
          <option value={CUSTOM_PORT}>{t('Type a port name')}</option>
        </select>
        <button id="btn-scan-ports" type="button" className="btn icon" onClick={scan} disabled={isScanning} aria-label={t('Look for ports again')} title={t('Look for ports again')}><RefreshCw size={14} className={isScanning ? 'spin' : ''} /></button>
      </Row>
      {suggested && suggested.name !== port && !isCustom && (
        <div className="notice"><span>{suggested.name} {t('looks like the ESP32.')}</span><button type="button" className="btn" onClick={() => choosePort(suggested.name)}>{t('Use')} {suggested.name}</button></div>
      )}
      <Row title="Bluetooth" help={t('The board appears as "Logitech MX Keys Wireless" in the Bluetooth settings of the PC that gets the keys.')}>
        <span className={`badge ${connection.isReady && telemetry.ble ? 'good' : ''}`}>{connection.isReady && telemetry.ble ? t('Paired') : t('Not paired')}</span>
      </Row>
      <ReleaseRow connection={connection} />
    </section>
  );
}

function HotkeySettings({ isRunning }) {
  const [shortcuts, setShortcuts] = useState(() => shortcutSettings.getShortcuts());
  const [failed, setFailed] = useState([]);
  const [listeningFor, setListeningFor] = useState(null); // 'toggleRun' | 'togglePause' | 'emergencyStop'

  useEffect(() => shortcutSettings.subscribe((next, notWorking) => {
    setShortcuts(next);
    setFailed(notWorking);
  }), []);

  const save = async (changes) => {
    const refused = await shortcutSettings.setShortcuts(changes);
    const names = Object.keys(changes).filter((name) => refused.includes(name));
    if (names.length) toast('error', t('Windows refused {0}. Another program is probably using it.', names.map((n) => changes[n]).join(', ')));
    else toast('success', t('Hotkeys saved.'));
  };

  // Set a hotkey by pressing it
  useEffect(() => {
    if (!listeningFor) return undefined;
    suspendGlobalShortcuts(true); // so the current hotkeys can be pressed without firing

    const handleKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
      if (e.code === 'Escape') {
        setListeningFor(null);
        return;
      }
      const shortcut = shortcutFromEvent(e);
      const problem = shortcut ? shortcutProblem(listeningFor, shortcut, shortcutSettings.getShortcuts()) : t('That key cannot be a hotkey.');
      if (problem) {
        toast('warning', problem);
        return; // keep listening for another key
      }
      save({ [listeningFor]: shortcut });
      setListeningFor(null);
    };
    const cancel = () => setListeningFor(null);

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('blur', cancel);
      suspendGlobalShortcuts(false);
    };
  }, [listeningFor]);

  const toggle = (action) => {
    if (isRunning) toast('warning', t('Stop the macro before changing hotkeys.'));
    else setListeningFor(listeningFor === action ? null : action);
  };

  return (
    <section className="panel">
      {Object.entries(SHORTCUT_LABELS).map(([action, label]) => (
        <Row key={action} title={t(label)} help={listeningFor === action ? t('Press the new key now. Esc cancels.') : t(HOTKEY_HELP[action])}>
          <button id={`btn-hotkey-${action}`} type="button" className={`btn hotkey ${listeningFor === action ? 'listening' : ''}`} onClick={() => toggle(action)} title={t('Click to change')}>
            {listeningFor === action ? t('Press a key') : shortcuts[action]}
          </button>
        </Row>
      ))}
      {failed.length > 0 && (
        <div className="notice error" id="hotkey-failed"><AlertTriangle size={14} /> <span>{t('Not working:')} {failed.map((n) => `${t(SHORTCUT_LABELS[n])} (${shortcuts[n]})`).join(', ')}{t('. Another program is using the key, so choose a different one.')}</span></div>
      )}
      <Row title={t('Hotkeys work while other programs are open')} help={t('If one does nothing in a program that runs as administrator, run this app as administrator too.')}>
        <button id="btn-reset-hotkeys" type="button" className="btn quiet" onClick={() => save(DEFAULT_SHORTCUTS)}>{t('Reset to F6, F7, F8, F9')}</button>
      </Row>
    </section>
  );
}

function GuardSettings() {
  const [guard, setGuard] = useState(() => focusGuardService.getState());
  useEffect(() => focusGuardService.subscribe(setGuard), []);
  const { process, title } = guard.currentFocus;

  return (
    <section className="panel">
      <Row title={t('Pause when I leave the window')} help={t('The macro carries on when you come back to it.')}>
        <Switch id="switch-guard" checked={guard.enabled} onChange={(on) => focusGuardService.setEnabled(on)} label={t('Pause when I leave the window')} />
      </Row>
      {guard.enabled && (
        <Row title={t('Window')} help={process ? t('In front now: {0}{1}', process, title ? `, ${title}` : '') : t('Choose the program the macro is for.')} wide>
          <WindowPicker id="select-guard-window" target={guard.target} />
        </Row>
      )}
      {guard.enabled && !guard.target.process && <div className="notice"><AlertTriangle size={14} /> <span>{t('Choose a window. Until then the macro never pauses by itself.')}</span></div>}
    </section>
  );
}

function AlertSettings() {
  const [atEnd, setAtEnd] = useState(alertAtEnd.get);
  const [hasSound, setHasSound] = useState(alertSound.get);
  const change = (setting, show) => (isOn) => { setting.set(isOn); show(isOn); };
  return (
    <section className="panel">
      <Row title={t('When a flow ends by itself')} help={t('Also over other windows, in the floating panel. Not when you stop it, or while you are in this app.')}>
        <Switch id="switch-alert-end" checked={atEnd} onChange={change(alertAtEnd, setAtEnd)} label={t('When a flow ends by itself')} />
      </Row>
      <Row title={t('Sound')} help={t('Plays with every alert, also with "Alert me" in a flow.')}>
        <button id="btn-alert-try" type="button" className="btn" onClick={() => showAlert({ title: 'Macro Control Center', text: t('This is what an alert looks like.') })}>{t('Try it')}</button>
        <Switch id="switch-alert-sound" checked={hasSound} onChange={change(alertSound, setHasSound)} label={t('Sound')} />
      </Row>
    </section>
  );
}

export function SettingsView({ connection, telemetry, autoStopMinutes, onAutoStopChange, onConnectHardware, onDisconnect, onModeChange, runFlow, onExportAll, onImport }) {
  const [version, setVersion] = useState('');
  const scale = useUiScale();
  const language = useLanguage();
  const isRunning = ['run', 'pause', 'live'].includes(telemetry.state);
  const mode = connection.settingsMode;
  const isInUse = connection.mode === mode; // the chosen flow can have a mode of its own

  useEffect(() => { window.electronAPI?.getVersion?.().then(setVersion).catch(() => {}); }, []);

  return (
    <div className="page">
      {window.electronAPI && (
        <>
          <h2 className="group-title">{t('What presses the keys')}</h2>
          <ModeSettings mode={mode} isRunning={isRunning} onChange={onModeChange} />
          {!isInUse && <div id="other-mode" className="notice"><AlertTriangle size={14} /> <span>{t('The flow "{0}" is chosen to run and has its own mode: {1}. This setting is for macros and for flows without their own.', runFlow?.name || '', t(modeInfo(connection.mode).name))}</span></div>}
        </>
      )}

      {isInUse && mode === 'board' && (
        <>
          <h2 className="group-title">{t('Board')}</h2>
          <BoardSettings connection={connection} telemetry={telemetry} onConnect={onConnectHardware} onDisconnect={onDisconnect} />
        </>
      )}
      {isInUse && mode === 'pc' && <section className="panel"><ReleaseRow connection={connection} /></section>}
      {isInUse && mode === 'window' && (
        <>
          <h2 className="group-title">{t('In the background')}</h2>
          <BackgroundSettings connection={connection} isRunning={isRunning} />
        </>
      )}
      {isInUse && mode === 'mumu' && (
        <>
          <h2 className="group-title">{t('MuMu player')}</h2>
          <MuMuSettings connection={connection} isRunning={isRunning} />
        </>
      )}

      <h2 className="group-title">{t('Hotkeys')}</h2>
      <HotkeySettings isRunning={isRunning} />

      <h2 className="group-title">{t('Stopping by itself')}</h2>
      {!isHiddenMode(mode) && <GuardSettings />}
      <section className="panel">
        <Row title={t('Auto-stop')} help={t('Stops a macro that has run this long. 0 means never.')}>
          <NumberField id="input-auto-stop" min={0} max={1440} value={autoStopMinutes} onCommit={onAutoStopChange} aria-label={t('Minutes until auto-stop')} /> <span className="muted">{t('minutes')}</span>
        </Row>
        {mode === 'board'
          ? <Row title={t('The board also protects itself')} help={t('It stops if this app goes silent for 2 seconds, or when you press its BOOT button.')} />
          : <Row title={t('If this app hangs or crashes')} help={t('Everything stops within 2 seconds, and no key stays pressed.')} />}
        <Row title={t('Playing online')} help={t('Many online games ban accounts that use macros. Close this app before you play them.{0}', mode === 'board' ? '' : t(' Without the board, competitive online games are refused.'))} />
      </section>

      {window.electronAPI && (
        <>
          <h2 className="group-title">{t('Alerts')}</h2>
          <AlertSettings />
          <h2 className="group-title">{t('Display')}</h2>
          <section className="panel">
            <Row title={t('Size')} help={t('Ctrl + and Ctrl - also change it. Ctrl 0 goes back to 120%.')}>
              <Segmented id="select-ui-scale" label={t('Size')} value={scale} options={SCALE_OPTIONS} onChange={setUiScale} />
            </Row>
            <Row title={t('Language')} help={t('The TH/EN button at the top does the same.')}>
              <Segmented id="select-language" label={t('Language')} value={language} options={LANGUAGES} onChange={setLanguage} />
            </Row>
          </section>
        </>
      )}

      {window.electronAPI?.mcp && (
        <>
          <h2 className="group-title">{t('Help from an AI')}</h2>
          <AiSettings Row={Row} />
        </>
      )}

      <h2 className="group-title">{t('Your macros and flows')}</h2>
      <section className="panel">
        <Row title={t('Back up')} help={t('Saves every macro and flow to one file. It contains the pictures of your flows.')}>
          <button id="btn-backup-all" type="button" className="btn" onClick={onExportAll}>{t('Save backup')}</button>
        </Row>
        <Row title={t('Restore')} help={t('Adds the macros and flows from a file. The ones you have stay as they are.')}>
          <FileButton id="btn-restore" className="btn" onText={onImport}>{t('Choose file')}</FileButton>
        </Row>
      </section>
      {version && <p className="small muted" style={{ textAlign: 'center' }}>Macro Control Center {version}</p>}
    </div>
  );
}
