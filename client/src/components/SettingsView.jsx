import React, { useState, useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  shortcutSettings, shortcutFromEvent, shortcutProblem, suspendGlobalShortcuts, DEFAULT_SHORTCUTS, SHORTCUT_LABELS
} from '../services/shortcutSettings.js';
import { serialManager } from '../services/serialManager.js';
import { INPUT_MODES, MUMU_PLAYER_KEY, isHiddenMode } from '../services/inputMode.js';
import { focusGuardService } from '../services/focusGuardService.js';
import { storage } from '../services/storage.js';
import { tryWindow } from '../services/windowTest.js';
import { toast } from '../services/uiBus.js';
import { UI_SCALES, setUiScale, useUiScale } from '../services/uiScale.js';
import { NumberField } from './NumberField';
import { FileButton, Segmented, Switch } from './ui';
import { WindowPicker } from './WindowPicker';

const CUSTOM_PORT = '__custom__';
const HOTKEY_HELP = {
  toggleRun: 'Starts the selected macro, or stops it.',
  togglePause: 'Pauses the macro and carries on from the same step.',
  emergencyStop: 'Stops at once and lets go of every key.'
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
      toast('warning', 'Stop what is running before changing this.');
      return;
    }
    setIsBusy(true);
    await onChange(id);
    setIsBusy(false);
  };
  return (
    <section className="panel macro-list" id="mode-list" role="radiogroup" aria-label="What presses the keys">
      {INPUT_MODES.map((m) => (
        <div key={m.id} className={`macro-row mode-row ${m.id === mode ? 'selected' : ''}`}>
          <button id={`mode-${m.id}`} type="button" role="radio" aria-checked={m.id === mode} className="macro-pick" onClick={() => choose(m.id)}>
            <i className="macro-dot" />
            <span className="mode-text"><strong>{m.name}</strong><span>{m.help}</span></span>
          </button>
        </div>
      ))}
    </section>
  );
}

const ReleaseRow = ({ connection }) => (
  <Row title="A key seems stuck" help="Lets go of every key and button that is still held.">
    <button id="btn-unstick" type="button" className="btn" disabled={!connection.isReady} onClick={() => serialManager.unstickKeys()}>Release all keys</button>
  </Row>
);

function BackgroundSettings({ connection, isRunning }) {
  const [trying, setTrying] = useState('');
  const process = connection.windowTarget;
  const tryOut = async (kind) => {
    setTrying(kind);
    try {
      const works = await tryWindow(process, kind);
      if (works) toast('success', `${process} reacted to the ${kind}. This mode should work with it.`);
      else if (works === false) toast('warning', `Nothing changed in ${process}. If you saw nothing either, it does not accept this mode. Use the board or "This PC" for it.`);
    } catch (err) {
      toast('error', err.message);
    }
    setTrying('');
  };
  const isLocked = isRunning || trying !== '' || !connection.isReady;
  return (
    <section className="panel">
      <Row title="Window for macros" help="Other windows may cover it, but it must not be minimized. A flow has its own window, chosen on the Flow page." wide>
        <WindowPicker id="select-window-target" target={{ process }} disabled={isLocked} onChoose={(p) => serialManager.setWindowTarget(p)} />
      </Row>
      <Row title="Does this program accept it?" help="Click: choose a spot where a click shows something. Key: types the letter a.">
        <button id="btn-try-click" type="button" className="btn" disabled={isLocked || !process} onClick={() => tryOut('click')}>{trying === 'click' ? 'Trying' : 'Try a click'}</button>
        <button id="btn-try-key" type="button" className="btn" disabled={isLocked || !process} onClick={() => tryOut('key')}>{trying === 'key' ? 'Trying' : 'Try a key'}</button>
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
  const [title, help] = !state ? ['Looking for MuMu', '']
    : !state.isInstalled ? ['MuMu is not installed', 'Install the MuMu player, then look again.']
      : player?.isRunning ? ['MuMu is open', 'It may be covered or minimized while a macro or flow works in it.']
        : ['MuMu is not open', 'Start the MuMu player, then look again.'];
  return (
    <section className="panel">
      <Row title={title} help={help} wide={state?.players.length > 1}>
        {state?.players.length > 1 && (
          <select id="select-mumu-player" value={player?.index ?? ''} disabled={isRunning} aria-label="MuMu player" onChange={(e) => choose(e.target.value)}>
            {state.players.map((p) => <option key={p.index} value={p.index}>{p.name}{p.isRunning ? '' : ' (not open)'}</option>)}
          </select>
        )}
        <span id="mumu-state" className={`badge ${player?.isRunning ? 'good' : ''}`}>{player?.isRunning ? 'Open' : 'Not open'}</span>
        <button id="btn-find-mumu" type="button" className="btn icon" onClick={look} disabled={isLooking} aria-label="Look for MuMu again" title="Look for MuMu again"><RefreshCw size={14} className={isLooking ? 'spin' : ''} /></button>
      </Row>
      <Row title="Pictures and clicks" help="Capture the pictures of a flow while this mode is on, because they have to come from MuMu itself. A click is a tap, scrolling is a swipe, and Esc is the back button. There is no right click." />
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

  const status = connection.isReady ? `Connected on ${port}`
    : connection.isConnected ? 'The board is starting'
      : connection.isReconnecting ? `Looking for ${port || 'the board'}` : 'Not connected';

  return (
    <section className="panel">
      <Row title={status} help={connection.isReady ? <>Firmware <span id="firmware-version">{connection.limits.fw || 'Original (update available)'}</span>. Holds up to {connection.limits.maxSteps} steps or {connection.limits.rx} bytes.</> : 'It connects by itself when you plug in the USB cable.'}>
        {connection.isConnected
          ? <button id="btn-disconnect-usb-hardware" type="button" className="btn" onClick={onDisconnect}>Disconnect</button>
          : <button id="btn-connect-usb-hardware" type="button" className="btn primary" onClick={connect} disabled={isConnecting || !port}>{isConnecting ? 'Connecting' : 'Connect'}</button>}
      </Row>
      <Row title="USB port" help={details ? details.badge : 'Usually found automatically.'} wide>
        {isCustom && (
          <input type="text" placeholder="COM8" value={customPort} autoFocus aria-label="Port name" onChange={(e) => {
            const name = e.target.value.trim().toUpperCase();
            setCustomPort(name);
            choosePort(name);
          }} />
        )}
        <select id="select-system-com-port" value={isCustom ? CUSTOM_PORT : port} aria-label="USB port" onChange={(e) => {
          setIsCustom(e.target.value === CUSTOM_PORT);
          if (e.target.value !== CUSTOM_PORT) choosePort(e.target.value);
        }}>
          {!isCustom && !details && <option value={port}>{port ? `${port} (not plugged in)` : 'Choose a port'}</option>}
          {ports.map((p) => <option key={p.name} value={p.name}>{p.friendlyName?.includes(p.name) ? p.friendlyName : `${p.friendlyName} (${p.name})`}{p.isRecommended ? ', ESP32' : ''}</option>)}
          <option value={CUSTOM_PORT}>Type a port name</option>
        </select>
        <button id="btn-scan-ports" type="button" className="btn icon" onClick={scan} disabled={isScanning} aria-label="Look for ports again" title="Look for ports again"><RefreshCw size={14} className={isScanning ? 'spin' : ''} /></button>
      </Row>
      {suggested && suggested.name !== port && !isCustom && (
        <div className="notice"><span>{suggested.name} looks like the ESP32.</span><button type="button" className="btn" onClick={() => choosePort(suggested.name)}>Use {suggested.name}</button></div>
      )}
      <Row title="Bluetooth" help='The board appears as "Logitech MX Keys Wireless" in the Bluetooth settings of the PC that gets the keys.'>
        <span className={`badge ${connection.isReady && telemetry.ble ? 'good' : ''}`}>{connection.isReady && telemetry.ble ? 'Paired' : 'Not paired'}</span>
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
    if (names.length) toast('error', `Windows refused ${names.map((n) => changes[n]).join(', ')}. Another program is probably using it.`);
    else toast('success', 'Hotkeys saved.');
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
      const problem = shortcut ? shortcutProblem(listeningFor, shortcut, shortcutSettings.getShortcuts()) : 'That key cannot be a hotkey.';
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
    if (isRunning) toast('warning', 'Stop the macro before changing hotkeys.');
    else setListeningFor(listeningFor === action ? null : action);
  };

  return (
    <section className="panel">
      {Object.entries(SHORTCUT_LABELS).map(([action, label]) => (
        <Row key={action} title={label} help={listeningFor === action ? 'Press the new key now. Esc cancels.' : HOTKEY_HELP[action]}>
          <button id={`btn-hotkey-${action}`} type="button" className={`btn hotkey ${listeningFor === action ? 'listening' : ''}`} onClick={() => toggle(action)} title="Click to change">
            {listeningFor === action ? 'Press a key' : shortcuts[action]}
          </button>
        </Row>
      ))}
      {failed.length > 0 && (
        <div className="notice error" id="hotkey-failed"><AlertTriangle size={14} /> <span>Not working: {failed.map((n) => `${SHORTCUT_LABELS[n]} (${shortcuts[n]})`).join(', ')}. Another program is using the key, so choose a different one.</span></div>
      )}
      <Row title="Hotkeys work while other programs are open" help="If one does nothing in a program that runs as administrator, run this app as administrator too.">
        <button id="btn-reset-hotkeys" type="button" className="btn quiet" onClick={() => save(DEFAULT_SHORTCUTS)}>Reset to F6, F7, F8</button>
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
      <Row title="Pause when I leave the window" help="The macro carries on when you come back to it.">
        <Switch id="switch-guard" checked={guard.enabled} onChange={(on) => focusGuardService.setEnabled(on)} label="Pause when I leave the window" />
      </Row>
      {guard.enabled && (
        <Row title="Window" help={process ? `In front now: ${process}${title ? `, ${title}` : ''}` : 'Choose the program the macro is for.'} wide>
          <WindowPicker id="select-guard-window" target={guard.target} />
        </Row>
      )}
      {guard.enabled && !guard.target.process && <div className="notice"><AlertTriangle size={14} /> <span>Choose a window. Until then the macro never pauses by itself.</span></div>}
    </section>
  );
}

export function SettingsView({ connection, telemetry, autoStopMinutes, onAutoStopChange, onConnectHardware, onDisconnect, onModeChange, onExportAll, onImport }) {
  const [version, setVersion] = useState('');
  const scale = useUiScale();
  const isRunning = ['run', 'pause', 'live'].includes(telemetry.state);
  const { mode } = connection;

  useEffect(() => { window.electronAPI?.getVersion?.().then(setVersion).catch(() => {}); }, []);

  return (
    <div className="page">
      {window.electronAPI && (
        <>
          <h2 className="group-title">What presses the keys</h2>
          <ModeSettings mode={mode} isRunning={isRunning} onChange={onModeChange} />
        </>
      )}

      {mode === 'board' && (
        <>
          <h2 className="group-title">Board</h2>
          <BoardSettings connection={connection} telemetry={telemetry} onConnect={onConnectHardware} onDisconnect={onDisconnect} />
        </>
      )}
      {mode === 'pc' && <section className="panel"><ReleaseRow connection={connection} /></section>}
      {mode === 'window' && (
        <>
          <h2 className="group-title">In the background</h2>
          <BackgroundSettings connection={connection} isRunning={isRunning} />
        </>
      )}
      {mode === 'mumu' && (
        <>
          <h2 className="group-title">MuMu player</h2>
          <MuMuSettings connection={connection} isRunning={isRunning} />
        </>
      )}

      <h2 className="group-title">Hotkeys</h2>
      <HotkeySettings isRunning={isRunning} />

      <h2 className="group-title">Stopping by itself</h2>
      {!isHiddenMode(mode) && <GuardSettings />}
      <section className="panel">
        <Row title="Auto-stop" help="Stops a macro that has run this long. 0 means never.">
          <NumberField id="input-auto-stop" min={0} max={1440} value={autoStopMinutes} onCommit={onAutoStopChange} aria-label="Minutes until auto-stop" /> <span className="muted">minutes</span>
        </Row>
        {mode === 'board'
          ? <Row title="The board also protects itself" help="It stops if this app goes silent for 2 seconds, or when you press its BOOT button." />
          : <Row title="If this app hangs or crashes" help="Everything stops within 2 seconds, and no key stays pressed." />}
        <Row title="Playing online" help={`Many online games ban accounts that use macros. Close this app before you play them.${mode === 'board' ? '' : ' Without the board, competitive online games are refused.'}`} />
      </section>

      {window.electronAPI && (
        <>
          <h2 className="group-title">Display</h2>
          <section className="panel">
            <Row title="Size" help="Ctrl + and Ctrl - also change it. Ctrl 0 goes back to 120%.">
              <Segmented id="select-ui-scale" label="Size" value={scale} options={SCALE_OPTIONS} onChange={setUiScale} />
            </Row>
          </section>
        </>
      )}

      <h2 className="group-title">Your macros and flows</h2>
      <section className="panel">
        <Row title="Back up" help="Saves every macro and flow to one file. It contains the pictures of your flows.">
          <button id="btn-backup-all" type="button" className="btn" onClick={onExportAll}>Save backup</button>
        </Row>
        <Row title="Restore" help="Adds the macros and flows from a file. The ones you have stay as they are.">
          <FileButton id="btn-restore" className="btn" onText={onImport}>Choose file</FileButton>
        </Row>
      </section>
      {version && <p className="small muted" style={{ textAlign: 'center' }}>Macro Control Center {version}</p>}
    </div>
  );
}
