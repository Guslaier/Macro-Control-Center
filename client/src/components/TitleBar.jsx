import React, { useEffect, useState } from 'react';
import { AppWindow, Bluetooth, Copy, Minus, Monitor, PictureInPicture2, Smartphone, Square, Usb, X } from 'lucide-react';
import { modeInfo } from '../services/inputMode.js';

const TABS = [
  ['dashboard', 'Run'],
  ['editor', 'Edit'],
  ['flow', 'Flow'],
  ['settings', 'Settings']
];

const MODE_ICONS = { board: Usb, pc: Monitor, window: AppWindow, mumu: Smartphone };

/** Without a board: where the keys go. Nothing to say for this PC, they go to whatever is in front. */
function targetText({ mode, windowTarget }, isThere) {
  if (mode === 'mumu') return isThere ? 'Open' : 'Not open';
  if (mode === 'window') return !windowTarget ? 'No window' : isThere ? windowTarget : `${windowTarget} not open`;
  return '';
}

export function linkText(connection) {
  if (connection.mode !== 'board') return connection.isReady ? modeInfo(connection.mode).short : 'Starting';
  if (connection.isReady) return connection.port || 'USB';
  if (connection.isConnected) return 'Starting';
  return connection.isReconnecting ? 'Waiting' : 'No board';
}

export function TitleBar({ currentTab, onSelectTab, connection, telemetry, hasUnsavedEdits }) {
  const api = window.electronAPI;
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    api?.isWindowMaximized?.().then((max) => setIsMaximized(!!max)).catch(() => {});
    return api?.onMaximizedChange?.((max) => setIsMaximized(!!max));
  }, []);

  const usbState = connection.isReady ? 'ok' : connection.isConnected || connection.isReconnecting ? 'wait' : '';
  const isPaired = connection.isReady && !!telemetry.ble;
  const isBoard = connection.mode === 'board';
  const ModeIcon = MODE_ICONS[connection.mode];
  const target = targetText(connection, isPaired);

  return (
    <header className="titlebar" onDoubleClick={(e) => { if (!e.target.closest('button')) api?.maximizeWindow(); }}>
      <img className="titlebar-icon" src="./icon.png" alt="" />
      <nav className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} id={`nav-tab-${id}`} type="button" className="tab" aria-current={currentTab === id ? 'page' : undefined} onClick={() => onSelectTab(id)}>
            {label}
            {id === 'editor' && hasUnsavedEdits && <span className="tab-mark" title="Unsaved changes" />}
          </button>
        ))}
      </nav>

      <div className="titlebar-end">
        <button id="link-usb" type="button" className={`link-status ${usbState}`} onClick={() => onSelectTab('settings')} title={isBoard ? 'USB cable to the board' : `Mode: ${modeInfo(connection.mode).name}`}>
          <ModeIcon size={14} /> {linkText(connection)}
        </button>
        {isBoard && (
          <button id="link-bluetooth" type="button" className={`link-status ${isPaired ? 'ok' : ''}`} onClick={() => onSelectTab('settings')} title="Bluetooth from the board to the PC that gets the keys">
            <Bluetooth size={14} /> {isPaired ? 'Paired' : 'Not paired'}
          </button>
        )}
        {target && (
          <button id="link-target" type="button" className={`link-status ${isPaired ? 'ok' : ''}`} onClick={() => onSelectTab('settings')} title="Where the keys go">
            <i className="state-dot" /> <span className="ellipsis">{target}</span>
          </button>
        )}
        {api && (
          <>
            <button id="btn-toggle-hud" type="button" className="btn quiet icon" onClick={() => api.toggleOverlay()} title="Show or hide the floating panel" aria-label="Show or hide the floating panel">
              <PictureInPicture2 size={15} />
            </button>
            <button id="btn-window-minimize" type="button" className="window-button" onClick={() => api.minimizeWindow()} aria-label="Minimize"><Minus size={14} /></button>
            <button id="btn-window-maximize" type="button" className="window-button" onClick={() => api.maximizeWindow()} aria-label={isMaximized ? 'Restore' : 'Maximize'}>
              {isMaximized ? <Copy size={12} style={{ rotate: '90deg' }} /> : <Square size={12} />}
            </button>
            <button id="btn-window-close" type="button" className="window-button close" onClick={() => api.closeWindow()} aria-label="Close"><X size={15} /></button>
          </>
        )}
      </div>
    </header>
  );
}
