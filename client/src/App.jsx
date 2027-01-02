import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { TitleBar } from './components/TitleBar';
import { RunView } from './components/RunView';
import { MacroEditor } from './components/MacroEditor';
import { FlowView } from './components/FlowView';
import { FlowRunBar } from './components/FlowRunBar';
import { SettingsView } from './components/SettingsView';
import { RunBar } from './components/RunBar';
import { UiHost } from './components/UiHost';
import { useFlows } from './hooks/useFlows.js';
import { useRunSession } from './hooks/useRunSession.js';
import { serialManager } from './services/serialManager.js';
import { BACKUP_TYPE, downloadJson, profileStorage } from './services/profileStorage.js';
import { showAlert } from './services/alerts.js';
import { flowControl, modeOf } from './services/flowControl.js';
import { macroControl } from './services/macroControl.js';
import { flowStorage } from './services/flowStorage.js';
import { analyzeFlow } from './services/flowModel.js';
import { runTarget } from './services/runTarget.js';
import { shortcutSettings, shortcutFromEvent } from './services/shortcutSettings.js';
import { focusGuardService } from './services/focusGuardService.js';
import { isHiddenMode, modeInfo } from './services/inputMode.js';
import { AiHost } from './components/AiHost';
import { SkillNotice } from './components/AiSettings';
import { aiRun } from './services/aiTools.js';
import { storage } from './services/storage.js';
import { askConfirm, toast } from './services/uiBus.js';
import { stepUiScale } from './services/uiScale.js';
import { analyzeProfile, formatDuration, usesMouse } from './services/macroModel.js';
import { t, useLanguage } from './services/language.js';

const AUTO_STOP_KEY = 'macro_control_auto_stop_minutes';
const MODE_START_MS = 2500; // after choosing something with another mode
const MAX_LOGS = 300;
const MAX_STATUS_LOGS = 60;

const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
const ZOOM_KEYS = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 };
const isActiveState = (state) => state === 'run' || state === 'pause';

/** The app itself plays a macro with mouse steps. On screen it looks like one that runs on the board. */
const withLiveMacro = (board, { isActive, mode, step, round }) => {
  if (isActive) return { ...board, state: mode === 'pause' ? 'pause' : 'run', isAway: mode === 'away', step, loop: round - 1 };
  return round && !isActiveState(board.state) ? { ...board, loop: round - 1 } : board;
};
const sendToMacro = (command) => {
  if (!macroControl.state.isActive) serialManager.sendCommand(command);
  else if (command === 'PAUSE') macroControl.pause();
  else macroControl.resume();
};

// Status lines arrive every second. Cap them on their own so they never push out real events.
function appendLog(logs, entry) {
  const next = [...logs, entry];
  if (entry.isStatus) {
    const statusLines = next.filter((l) => l.isStatus);
    if (statusLines.length > MAX_STATUS_LOGS) next.splice(next.indexOf(statusLines[0]), 1);
  }
  return next.slice(-MAX_LOGS);
}

export function App() {
  const [currentTab, setCurrentTab] = useState('dashboard'); // 'dashboard' | 'editor' | 'flow' | 'settings'
  const [profiles, setProfiles] = useState(() => profileStorage.getProfiles());
  const [targetProfileId, setTargetProfileId] = useState(() => profileStorage.getActiveProfileId());
  const [editorProfileId, setEditorProfileId] = useState(targetProfileId);
  const [board, setBoard] = useState(serialManager.telemetry);
  const [liveMacro, setLiveMacro] = useState(macroControl.state);
  const telemetry = useMemo(() => withLiveMacro(board, liveMacro), [board, liveMacro]);
  const [connection, setConnection] = useState(() => serialManager.getConnection());
  const [logs, setLogs] = useState([]);
  const [autoStopMinutes, setAutoStopMinutes] = useState(() => Number(storage.getItem(AUTO_STOP_KEY)) || 0);
  const [isGuardPaused, setIsGuardPaused] = useState(false);
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  const language = useLanguage();
  const session = useRunSession(telemetry);
  const flowStore = useFlows();
  const [flowRun, setFlowRun] = useState({ state: flowControl.state, lines: flowControl.lines });
  const flowProblems = useMemo(() => analyzeFlow(flowStore.flow, { profiles, mode: modeOf(flowStore.flow) }), [flowStore.flow, profiles, connection.settingsMode, language]);

  // F6 and Start run runFlow if there is one, otherwise targetProfile. The page that is open does not matter.
  const targetProfile = profiles.find((p) => p.id === targetProfileId) || profiles[0];
  const [runFlowId, setRunFlowId] = useState(() => runTarget.load(targetProfile, flowStore.flow));
  const runFlow = (api?.flow && flowStore.flows.find((f) => f.id === runFlowId)) || null;
  const runFlowProblems = useMemo(() => (runFlow ? analyzeFlow(runFlow, { profiles, mode: modeOf(runFlow) }) : []), [runFlow, profiles, connection.settingsMode, language]);
  // A flow can have a mode of its own. It counts while that flow is the chosen one.
  const wantedMode = runFlow ? runFlow.mode || connection.settingsMode : connection.settingsMode;
  useEffect(() => { serialManager.useMode(wantedMode); }, [wantedMode]);
  const editorProfile = profiles.find((p) => p.id === editorProfileId) || profiles[0];

  // Hotkeys and hardware events fire at any time, so they read the latest values from here
  const latest = useRef({});
  latest.current = { telemetry, targetProfile, runFlow, profiles, flowStore };
  const editorDirtyRef = useRef(false);
  const startRef = useRef({ busy: false, cancelled: false });

  // --- Hardware and system events ---
  useEffect(() => {
    const unsubs = [
      serialManager.onTelemetry(setBoard),
      macroControl.subscribe(setLiveMacro),
      serialManager.onConnectionChange(setConnection),
      serialManager.onLog((entry) => {
        setLogs((prev) => appendLog(prev, entry));
        if (entry.notify) toast(entry.type === 'ERR' ? 'error' : 'info', entry.text);
      }),
      // The board is up: make sure it holds the macro that Start runs. Flows and mouse steps are not kept there.
      serialManager.onReady(async () => {
        const { targetProfile: profile, runFlow: chosenFlow } = latest.current;
        // A test run of the AI must not change what the board holds
        if (aiRun.current?.isRunning || chosenFlow || !profile || profile.steps.length === 0 || usesMouse(profile)) return;
        if (serialManager.isActive()) await serialManager.stopAndWait();
        const res = await serialManager.syncProfile(profile);
        if (res.ok) serialManager.addLog('SYSTEM', t('"{0}" is loaded.', profile.name));
        else toast('error', t('"{0}" was not loaded: {1}', profile.name, res.error));
      }),
      storage.onError((message) => toast('error', t('Could not save: {0}', t(message))))
    ];

    serialManager.switching.then(() => serialManager.autoConnect());
    shortcutSettings.applyToSystem().then((failed) => {
      if (failed.length > 0) {
        const keys = failed.map((name) => shortcutSettings.getShortcuts()[name]).join(', ');
        toast('warning', t('Another program is using {0}. Pick a different hotkey in Settings.', keys));
      }
    });
    if (storage.recovered) {
      toast('warning', t('The saved data was damaged, so the last good backup was restored.'));
    }

    return () => unsubs.forEach((unsub) => unsub());
  }, []);

  // --- Actions ---
  const handleStop = useCallback(() => {
    startRef.current.cancelled = true;
    aiRun.endPass?.(); // who stops something wants to be asked again
    focusGuardService.clearAutoPause();
    api?.hideOverlay();
    const { isActive, isDry } = flowControl.state;
    if (isActive) flowControl.stop();
    if (isActive && isDry) return true;
    macroControl.stop();
    return serialManager.sendCommand('STOP');
  }, []);

  /** The app plays these itself, and nothing is written to the board */
  const playMouseMacro = async (profile) => {
    const [problem] = analyzeProfile(profile, serialManager.limits, serialManager.mode).errors;
    if (problem) {
      toast('error', problem);
      return;
    }
    startRef.current.cancelled = false;
    focusGuardService.clearAutoPause();
    const result = await macroControl.start(profile);
    if (!result.ok) toast('error', `"${profile.name}": ${result.text}`);
    else if (result.text === t('Finished.')) {
      const loops = profile.loopMode === 'count' ? profile.targetLoops : 1;
      toast('success', loops === 1 ? t('"{0}" finished: 1 loop.', profile.name) : t('"{0}" finished: {1} loops.', profile.name, loops));
    }
  };

  const handleStart = useCallback(async () => {
    const start = startRef.current;
    if (start.busy || flowControl.state.isActive || macroControl.state.isActive) return;
    if (!serialManager.isReady) {
      toast('error', serialManager.isConnected || !serialManager.isBoard
        ? t('{0} has not answered yet. Wait a moment and try again.', serialManager.who)
        : t('Connect the ESP32 first.'));
      return;
    }

    if (usesMouse(latest.current.targetProfile)) {
      await playMouseMacro(latest.current.targetProfile);
      return;
    }

    macroControl.forget();
    start.busy = true;
    start.cancelled = false;
    try {
      // Does nothing when the board already has this exact macro
      const sync = await serialManager.syncProfile(latest.current.targetProfile);
      if (!sync.ok) {
        toast('error', sync.error);
        return;
      }
      if (start.cancelled) return;
      focusGuardService.clearAutoPause();
      await serialManager.run();
    } finally {
      start.busy = false;
    }
  }, []);

  // --- Flows ---
  const startFlow = useCallback(async (id, isDry = false) => {
    document.activeElement?.blur?.(); // lets a number field that is still being typed in finish
    await null;
    const { flowStore: store, profiles: macros, telemetry: now } = latest.current;
    const flow = store.latest(id);
    if (!flow || flowControl.state.isActive) return;
    if (startRef.current.busy || isActiveState(now.state)) {
      toast('error', t('Stop the running macro first.'));
      return;
    }
    const [problem] = analyzeFlow(flow, { profiles: macros, mode: modeOf(flow) });
    if (problem) {
      toast('error', problem.text);
      return;
    }
    store.flush();
    if (!isDry && serialManager.mode !== modeOf(flow)) await serialManager.useMode(flow.mode);
    if (!isDry) await serialManager.whenReady(MODE_START_MS);
    if (flowControl.state.isActive) return;
    const result = await flowControl.start(flow, { profiles: macros, isDry });
    const type = !result.ok ? 'error' : result.text === t('Finished.') ? 'success' : 'info';
    toast(type, `"${flow.name}": ${result.text}`);
  }, []);

  useEffect(() => flowControl.subscribe((state, lines) => setFlowRun({ state, lines })), []);
  useEffect(() => {
    if (flowRun.state.isActive) api?.showOverlay();
    else api?.hideOverlay();
  }, [flowRun.state.isActive]);
  useEffect(() => {
    const { isActive, name, process, mode, isDry, round } = flowRun.state;
    const text = flowRun.lines.at(-1)?.text || '';
    api?.publish({ type: 'flow', flow: isActive ? { name, mode, isDry, round, text, process } : null });
  }, [flowRun]);
  useEffect(() => {
    const { state, step, loop, isAway } = telemetry;
    api?.publish({ type: 'macro', macro: liveMacro.isActive ? { state, step, loop, isAway } : null });
  }, [liveMacro]);

  const handlePause = useCallback(() => {
    if (flowControl.state.isActive) {
      flowControl.pause();
      return;
    }
    focusGuardService.clearAutoPause();
    sendToMacro('PAUSE');
  }, []);

  const handleResume = useCallback(() => {
    if (flowControl.state.isActive) {
      flowControl.resume();
      return;
    }
    focusGuardService.clearAutoPause();
    sendToMacro('RESUME');
  }, []);

  const handleToggleRun = useCallback(() => {
    if (flowControl.state.isActive || startRef.current.busy || isActiveState(latest.current.telemetry.state)) handleStop();
    else if (latest.current.runFlow) startFlow(latest.current.runFlow.id);
    else handleStart();
  }, [handleStart, handleStop, startFlow]);

  const handleTogglePause = useCallback(() => {
    const { state } = latest.current.telemetry;
    if (flowControl.state.isActive) (flowControl.state.mode === 'pause' ? handleResume : handlePause)();
    else if (state === 'run') handlePause();
    else if (state === 'pause') handleResume();
  }, [handlePause, handleResume]);

  // --- What happens when the macro starts, ends, or runs too long ---
  const previousStateRef = useRef('idle');
  useEffect(() => {
    const previous = previousStateRef.current;
    previousStateRef.current = telemetry.state;

    if (telemetry.state === 'run') {
      api?.showOverlay();
    } else if (!isActiveState(telemetry.state)) {
      focusGuardService.clearAutoPause();
      if (isActiveState(previous)) api?.hideOverlay();
      if (previous === 'run' && telemetry.state === 'idle' && telemetry.ble &&
          targetProfile.loopMode !== 'infinite' && telemetry.loop > 0 && !usesMouse(targetProfile)) {
        toast('success', telemetry.loop === 1 ? t('"{0}" finished: 1 loop.', targetProfile.name) : t('"{0}" finished: {1} loops.', targetProfile.name, telemetry.loop));
      }
    }
  }, [telemetry.state]);

  useEffect(() => {
    if (!autoStopMinutes || !session.isActive || startRef.current.cancelled) return;
    if (session.elapsedMs >= autoStopMinutes * 60000) {
      handleStop();
      toast('info', t('Auto-stop: the macro ran for {0}.', formatDuration(session.elapsedMs)));
    }
  }, [session, autoStopMinutes, handleStop]);

  const handleAutoStopChange = (minutes) => {
    setAutoStopMinutes(minutes);
    storage.setItem(AUTO_STOP_KEY, minutes);
  };

  // --- Focus Guard ---
  useEffect(() => {
    if (!api?.onFocusChanged) return undefined;
    let sent = null;
    const unsubState = focusGuardService.subscribe(({ isAutoPaused }) => {
      setIsGuardPaused(isAutoPaused);
      if (isAutoPaused !== sent) api.publish({ type: 'guard', isAutoPaused });
      sent = isAutoPaused;
    });
    const unsubFocus = api.onFocusChanged((focus) => {
      if (isHiddenMode(serialManager.mode)) return; // the window does not have to be in front
      const action = focusGuardService.evaluateFocusChange(focus, latest.current.telemetry.state);
      if (action === 'PAUSE') {
        serialManager.addLog('SYSTEM', t('[FOCUS GUARD] Switched to "{0}". Macro paused.', focus.process));
        sendToMacro('PAUSE');
      } else if (action === 'RESUME') {
        serialManager.addLog('SYSTEM', t('[FOCUS GUARD] Back in "{0}". Macro resumed.', focus.process));
        sendToMacro('RESUME');
      }
    });
    return () => {
      unsubState();
      unsubFocus();
    };
  }, []);

  /** Something just went wrong, and the user wants to see it afterwards */
  const handleSaveClip = useCallback(async () => {
    const { isActive, name } = flowControl.state;
    if (isActive && (await flowControl.clip(t('Saved with the hotkey')))) showAlert({ title: name, text: t('The last half minute is saved. It is on the Flow page, under "Recorded runs".'), hasSound: false });
  }, []);

  // --- Global hotkeys and HUD buttons ---
  useEffect(() => {
    if (!api?.onShortcut) return undefined;
    const unsubShortcut = api.onShortcut(({ action }) => {
      serialManager.addLog('SYSTEM', t('Hotkey: {0}', action));
      if (action === 'TOGGLE_RUN') handleToggleRun();
      else if (action === 'TOGGLE_PAUSE') handleTogglePause();
      else if (action === 'EMERGENCY_STOP') handleStop();
      else if (action === 'SAVE_CLIP') handleSaveClip();
    });
    const unsubOverlay = api.onOverlayCommand((cmd) => {
      if (cmd === 'PAUSE') handlePause();
      else if (cmd === 'RESUME') handleResume();
      else if (cmd === 'STOP') handleStop();
      else if (cmd === 'UNSTICK') serialManager.unstickKeys();
    });
    return () => {
      unsubShortcut();
      unsubOverlay();
    };
  }, [handleToggleRun, handleTogglePause, handlePause, handleResume, handleStop]);

  // Works in a browser, and in the app if another program has taken the global hotkey
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.defaultPrevented || e.repeat) return;
      if (e.ctrlKey && !e.altKey && e.code in ZOOM_KEYS && api) {
        e.preventDefault();
        stepUiScale(ZOOM_KEYS[e.code]);
        return;
      }
      const pressed = shortcutFromEvent(e);
      if (!pressed) return;
      const isTyping = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName);
      if (isTyping && !/^(F\d+|.*(Ctrl|Alt)\+.+)$/.test(pressed)) return;

      const shortcuts = shortcutSettings.getShortcuts();
      const run = {
        [shortcuts.toggleRun]: handleToggleRun,
        [shortcuts.togglePause]: handleTogglePause,
        [shortcuts.emergencyStop]: handleStop,
        [shortcuts.saveClip]: handleSaveClip
      }[pressed];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleToggleRun, handleTogglePause, handleStop]);

  // --- Closing with unsaved edits ---
  const handleDirtyChange = useCallback((dirty) => {
    editorDirtyRef.current = dirty;
    setHasUnsavedEdits(dirty);
    api?.setUnsavedChanges(dirty);
  }, []);

  useEffect(() => api?.onCloseRequested?.(async () => {
    setCurrentTab('editor');
    const leave = await askConfirm({
      title: t('Unsaved changes'),
      message: t('The macro you are editing has changes that are not saved. Close without saving them?'),
      confirmLabel: t('Close without saving'),
      cancelLabel: t('Keep editing'),
      danger: true
    });
    if (leave) api.closeWindow(true);
  }), []);

  // --- Profiles ---
  const loadOnBoard = async (profile) => {
    if (!serialManager.isReady || profile.steps.length === 0 || usesMouse(profile)) return;
    const res = await serialManager.syncProfile(profile);
    if (!res.ok) toast('error', t('"{0}" was not loaded: {1}', profile.name, res.error));
    else if (!res.unchanged) toast('success', serialManager.isBoard ? t('"{0}" is loaded on the board.', profile.name) : t('"{0}" is ready to run.', profile.name));
  };

  // --- Choosing what F6 and Start run ---
  /** Resolves to true when nothing runs any more, so something else can be chosen */
  const stopToSwitch = async (name) => {
    const { state } = flowControl;
    if (!state.isActive && !isActiveState(latest.current.telemetry.state)) return true;
    const confirmed = await askConfirm({
      title: t('Stop and switch'),
      message: t('"{0}" is running. Stop it and switch to "{1}"?', state.isActive ? state.name : latest.current.targetProfile.name, name),
      confirmLabel: t('Stop and switch')
    });
    if (!confirmed) return false;
    startRef.current.cancelled = true;
    if ((await flowControl.stopAndWait()) && (await macroControl.stopAndWait()) && (await serialManager.stopAndWait())) return true;
    toast('error', t('{0} did not stop, so nothing was switched.', serialManager.who));
    return false;
  };
  const setRunFlow = (id) => {
    setRunFlowId(id);
    runTarget.setFlowId(id);
  };
  const switchToMacro = async (profile) => {
    if (!(await stopToSwitch(profile.name))) return;
    setRunFlow(null);
    setTargetProfileId(profile.id);
    profileStorage.setActiveProfileId(profile.id);
    await loadOnBoard(profile);
  };
  const switchToFlow = async (flow) => {
    if (await stopToSwitch(flow.name)) setRunFlow(flow.id);
  };

  const handleSelectMacro = (profile) => {
    if (runFlow || profile.id !== targetProfile.id) switchToMacro(profile);
  };
  const handleSelectFlow = (flow) => {
    if (flow.id !== runFlow?.id) switchToFlow(flow);
  };

  const handleSaveProfile = (updated) => {
    if (updated.id === targetProfileId && isActiveState(telemetry.state)) {
      toast('error', t('This macro is running. Stop it before saving changes.'));
      return null;
    }
    const saved = profileStorage.updateProfile(updated);
    setProfiles(profileStorage.getProfiles());
    serialManager.addLog('SYSTEM', t('Saved "{0}"', saved.name));
    if (!runFlow && saved.id === targetProfileId && connection.isReady && saved.steps.length > 0 && !usesMouse(saved)) loadOnBoard(saved);
    else toast('success', t('Saved "{0}".', saved.name));
    return saved;
  };

  const handleCreateProfile = () => {
    const created = profileStorage.createProfile(t('New macro'));
    setProfiles(profileStorage.getProfiles());
    setEditorProfileId(created.id);
  };

  // Opening another macro from the Run page replaces the draft in the editor
  const canLeaveDraft = async () => !editorDirtyRef.current || askConfirm({
    title: t('Unsaved changes'),
    message: t('"{0}" has changes that are not saved. Continue without them?', editorProfile.name),
    confirmLabel: t('Discard changes'),
    danger: true
  });
  const openInEditor = async (id) => {
    if (id !== editorProfile.id && !(await canLeaveDraft())) return;
    setEditorProfileId(id);
    setCurrentTab('editor');
  };
  const createAndOpen = async () => {
    if (!(await canLeaveDraft())) return;
    handleCreateProfile();
    setCurrentTab('editor');
  };

  const handleDuplicateProfile = (id) => {
    const copy = profileStorage.duplicateProfile(id);
    if (!copy) return;
    setProfiles(profileStorage.getProfiles());
    setEditorProfileId(copy.id);
  };

  const handleDeleteProfile = (id) => {
    if (id === targetProfileId && isActiveState(telemetry.state)) {
      toast('error', t('This macro is running. Stop it before deleting it.'));
      return;
    }
    const remaining = profileStorage.deleteProfile(id);
    setProfiles(remaining);
    if (editorProfileId === id) setEditorProfileId(remaining[0].id);
    if (targetProfileId !== id) return;
    if (!runFlow) switchToMacro(remaining[0]);
    else {
      setTargetProfileId(remaining[0].id);
      profileStorage.setActiveProfileId(remaining[0].id);
    }
  };

  // --- Flows on the Run and Flow pages ---
  const openFlow = (id) => {
    if (id !== flowStore.flow.id) flowStore.select(id);
    setCurrentTab('flow');
  };
  const createFlowAndOpen = () => {
    flowStore.create();
    setCurrentTab('flow');
  };
  const handleDeleteFlow = (flow) => {
    flowStore.remove(flow.id);
    if (flow.id !== runFlow?.id) return;
    setRunFlow(null);
    toast('info', t('Start now runs the macro "{0}".', targetProfile.name));
  };

  const handleImport = async (text) => {
    try {
      const imported = profileStorage.importFromJson(text);
      setProfiles(profileStorage.getProfiles());
      if (imported.length && !editorDirtyRef.current) setEditorProfileId(imported[0].id);
      const macroIds = Object.fromEntries(imported.map((p) => [p.importedFrom, p.id]));
      const flowCount = await flowStore.importFrom(JSON.parse(text.replace(/^\uFEFF/, '')), macroIds);
      const parts = [];
      if (imported.length === 1) parts.push(`"${imported[0].name}"`);
      else if (imported.length) parts.push(t('{0} macros', imported.length));
      if (flowCount) parts.push(flowCount === 1 ? t('a flow') : t('{0} flows', flowCount));
      toast('success', t('Imported {0}.', parts.join(t(' and '))));
    } catch (err) {
      toast('error', err.message);
    }
  };

  const handleExportAll = async () => {
    try {
      const count = profileStorage.exportAll(await flowStorage.pack(flowStore.flows));
      toast('success', t('Backup of {0} macros and {1} flows created.', count, flowStore.flows.length));
    } catch (err) {
      toast('error', err.message);
    }
  };
  const handleExportFlow = async (flow) => {
    try {
      const used = new Set(flowStorage.macrosOf(flow));
      const data = await flowStorage.pack([flow]);
      downloadJson({ type: BACKUP_TYPE, version: 1, savedAt: new Date().toISOString(), profiles: profiles.filter((p) => used.has(p.id)), ...data }, flow.name);
    } catch (err) {
      toast('error', err.message);
    }
  };

  const isFlowBarShown = flowRun.state.isActive || (runFlow && !isActiveState(telemetry.state));

  const handleConnectHardware = async (portName) => {
    const ok = await serialManager.connectHardware(portName);
    if (!ok) toast('error', t('Could not connect to {0}. The board log on the Run page has details.', portName || serialManager.targetPort || t('a port')));
    return ok;
  };

  const handleModeChange = async (mode) => {
    if (flowControl.state.isActive || macroControl.state.isActive || serialManager.isActive()) handleStop();
    serialManager.setSettingsMode(mode);
    await serialManager.useMode(latest.current.runFlow?.mode || mode);
    if (serialManager.mode === mode) toast('success', t('Now in use: {0}.', t(modeInfo(mode).name)));
    else toast('info', t('Saved. The flow "{0}" keeps its own mode: {1}.', latest.current.runFlow.name, t(modeInfo(serialManager.mode).name)));
  };

  return (
    <div className="app-shell">
      <TitleBar currentTab={currentTab} onSelectTab={setCurrentTab} connection={connection} telemetry={telemetry} hasUnsavedEdits={hasUnsavedEdits} />

      <SkillNotice />
      <main className="app-main">
        {currentTab === 'dashboard' && (
          <RunView
            telemetry={telemetry}
            connection={connection}
            session={session}
            autoStopMinutes={autoStopMinutes}
            problems={analyzeProfile(targetProfile, connection.limits, connection.mode)}
            logs={logs}
            onClearLogs={() => setLogs([])}
            profile={targetProfile}
            profiles={profiles}
            flow={runFlow}
            flows={api?.flow ? flowStore.flows : []}
            flowState={flowRun.state}
            flowLines={flowRun.lines}
            flowProblems={runFlowProblems}
            onSelectProfile={handleSelectMacro}
            onEditProfile={openInEditor}
            onCreateProfile={createAndOpen}
            onSelectFlow={handleSelectFlow}
            onEditFlow={openFlow}
            onCreateFlow={createFlowAndOpen}
            onConnectHardware={handleConnectHardware}
            onUsePc={() => handleModeChange('pc')}
            onOpenSettings={() => setCurrentTab('settings')}
          />
        )}

        {/* Stays mounted, so switching tabs never throws away unsaved edits */}
        <div className="tab-fill" hidden={currentTab !== 'editor'}>
          <MacroEditor
            key={editorProfile.id}
            isVisible={currentTab === 'editor'}
            profile={editorProfile}
            targetProfileId={runFlow ? null : targetProfile.id}
            telemetry={telemetry}
            limits={connection.limits}
            mode={connection.settingsMode}
            profiles={profiles}
            onDirtyChange={handleDirtyChange}
            onSaveProfile={handleSaveProfile}
            onUseAsTarget={switchToMacro}
            onSelectProfile={setEditorProfileId}
            onCreateProfile={handleCreateProfile}
            onDuplicateProfile={handleDuplicateProfile}
            onDeleteProfile={handleDeleteProfile}
            onExportProfile={(p) => profileStorage.exportToJson(p)}
            onImportProfile={handleImport}
          />
        </div>

        {currentTab === 'flow' && (
          <FlowView
            store={flowStore}
            profiles={profiles}
            connection={connection}
            state={flowRun.state}
            lines={flowRun.lines}
            problems={flowProblems}
            isChosen={flowStore.flow.id === runFlow?.id}
            runFlowId={runFlow?.id}
            onUse={handleSelectFlow}
            onTry={(flow) => startFlow(flow.id, true)}
            onDelete={handleDeleteFlow}
            onExport={handleExportFlow}
            onImport={handleImport}
          />
        )}

        {currentTab === 'settings' && (
          <SettingsView
            connection={connection}
            telemetry={telemetry}
            autoStopMinutes={autoStopMinutes}
            onAutoStopChange={handleAutoStopChange}
            onConnectHardware={handleConnectHardware}
            onDisconnect={() => serialManager.disconnect()}
            onModeChange={handleModeChange}
            runFlow={runFlow}
            onExportAll={handleExportAll}
            onImport={handleImport}
          />
        )}
      </main>

      {isFlowBarShown ? (
        <FlowRunBar
          flow={runFlow}
          state={flowRun.state}
          problem={runFlowProblems[0]?.text}
          connection={connection}
          onStart={() => startFlow(runFlow.id)}
          onPause={handlePause}
          onResume={handleResume}
          onStop={handleStop}
        />
      ) : (
        <RunBar
          profile={targetProfile}
          telemetry={telemetry}
          connection={connection}
          session={session}
          isGuardPaused={isGuardPaused}
          onStart={handleStart}
          onPause={handlePause}
          onResume={handleResume}
          onStop={handleStop}
        />
      )}
      {api?.flow && <AiHost store={flowStore} profiles={profiles} onProfilesChange={() => setProfiles(profileStorage.getProfiles())} isBusy={() => startRef.current.busy || flowControl.state.isActive || isActiveState(latest.current.telemetry.state)} wantedMode={wantedMode} />}
      <UiHost />
    </div>
  );
}
export default App;
