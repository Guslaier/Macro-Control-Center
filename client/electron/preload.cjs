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
  showAlert: (alert) => ipcRenderer.invoke('alert:show', alert),
  currentAlert: () => ipcRenderer.invoke('alert:current'),
  closeAlert: () => ipcRenderer.invoke('alert:close'),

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
    ['capture', 'pick-area', 'pick-point', 'pick-sensor', 'test', 'find', 'front', 'to-front', 'cursor', 'at', 'place', 'picture', 'export-pictures', 'import-pictures', 'clean-pictures', 'set-running', 'compare', 'note',
      'read', 'watch', 'learn', 'health', 'live', 'live-state', 'live-stop', 'rec-start', 'rec-clip', 'rec-event', 'rec-stop', 'rec-list', 'rec-get', 'rec-picture', 'rec-keep', 'rec-remove', 'rec-measure', 'rec-sheet', 'make-picture', 'colors']
      .map((name) => [name.replace(/-(.)/g, (_, c) => c.toUpperCase()), (query) => ipcRenderer.invoke(`flow:${name}`, query)])
  ),

  // An AI on this PC that helps, see mcp.cjs
  mcp: {
    set: (isOn) => ipcRenderer.invoke('mcp:set', isOn),
    status: () => ipcRenderer.invoke('mcp:status'),
    newToken: () => ipcRenderer.invoke('mcp:new-token'),
    connectClaude: () => ipcRenderer.invoke('mcp:connect-claude'),
    connectAntigravity: () => ipcRenderer.invoke('mcp:connect-antigravity'),
    skill: () => ipcRenderer.invoke('mcp:skill'),
    addSkill: () => ipcRenderer.invoke('mcp:add-skill'),
    skillState: () => ipcRenderer.invoke('mcp:skill-state'),
    answer: (id, answer) => ipcRenderer.invoke('mcp:answer', id, answer),
    callForUser: () => ipcRenderer.invoke('mcp:call-for-user'),
    onStatus: subscribe('mcp:status'),
    onCall: subscribe('mcp:call')
  },

  // Live state shared between the main window and the HUD
  publish: (message) => ipcRenderer.invoke('bus:publish', message),
  onMessage: subscribe('bus:message')
});
