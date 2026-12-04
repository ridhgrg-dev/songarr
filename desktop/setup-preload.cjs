const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('songarrSetup', {
  read: () => ipcRenderer.invoke('setup:read'),
  connect: (url) => ipcRenderer.invoke('setup:connect', url)
});
