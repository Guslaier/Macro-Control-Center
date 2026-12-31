const { contextBridge, ipcRenderer } = require('electron');

// Every on* helper returns its own unsubscribe function
const subscribe = (channel) => (callback) => {
  const listener = (event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  getVersion: () => ipcRenderer.invoke('app:get-version'),

  // Frameless window controls
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: (force = false) => ipcRenderer.invoke('window:close', force),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onMaximizedChange: subscribe('window:maximized-change'),
  setUnsavedChanges: (unsaved) => ipcRenderer.invoke('window:set-unsaved', unsaved),
  onCloseRequested: subscribe('app:close-requested'),

  // Serial port
  connectSerial: (portPath) => ipcRenderer.invoke('serial:connect', portPath),
  disconnectSerial: () => ipcRenderer.invoke('serial:disconnect'),
  sendSerial: (packet) => ipcRenderer.invoke('serial:send', packet),
  listPorts: () => ipcRenderer.invoke('serial:list-ports'),
  getSerialStatus: () => ipcRenderer.invoke('serial:status'),
  onSerialData: subscribe('serial:data'),
  onSerialStatus: subscribe('serial:status'),
  listMuMu: () => ipcRenderer.invoke('mumu:list'),

  // Global shortcuts
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  updateShortcuts: (shortcuts) => ipcRenderer.invoke('shortcuts:update', shortcuts),
  suspendShortcuts: (suspended) => ipcRenderer.invoke('shortcuts:suspend', suspended),
  onShortcut: subscribe('shortcut:triggered'),

  // Floating HUD
  showOverlay: () => ipcRenderer.invoke('overlay:show'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide'),
  toggleOverlay: () => ipcRenderer.invoke('overlay:toggle'),
  sendOverlayCommand: (cmd) => ipcRenderer.invoke('overlay:send-command', cmd),
  onOverlayCommand: subscribe('overlay:command'),

  // Foreground window monitoring
  getFocusedWindow: () => ipcRenderer.invoke('focus:get'),
  listWindows: () => ipcRenderer.invoke('windows:list'),
  onFocusChanged: subscribe('focus:changed'),

  // Saved settings and macros
  loadStore: () => ipcRenderer.sendSync('store:load'),
  setStoreItem: (key, value) => ipcRenderer.invoke('store:set', key, value),
  onStoreChanged: subscribe('store:changed'),

  // Flows. Every call answers { ok, result } or { ok: false, code, error }.
  flow: Object.fromEntries(
    ['capture', 'pick-area', 'pick-point', 'test', 'find', 'front', 'cursor', 'at', 'place', 'picture', 'export-pictures', 'import-pictures', 'clean-pictures', 'set-running', 'compare', 'note']
      .map((name) => [name.replace(/-(.)/g, (_, c) => c.toUpperCase()), (query) => ipcRenderer.invoke(`flow:${name}`, query)])
  ),

  // Live state shared between the main window and the HUD
  publish: (message) => ipcRenderer.invoke('bus:publish', message),
  onMessage: subscribe('bus:message')
});
