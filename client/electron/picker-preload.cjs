const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('picker', {
  send: (type, data) => ipcRenderer.invoke('picker:message', type, data)
});
