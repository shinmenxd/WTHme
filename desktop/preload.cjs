const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wthmeDesktop', {
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke('desktop:get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('desktop:save-settings', settings),
});
