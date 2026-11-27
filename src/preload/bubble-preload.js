const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel) => (listener) => ipcRenderer.on(channel, (_event, payload) => listener(payload));

contextBridge.exposeInMainWorld('island', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  replace: (text) => ipcRenderer.send('translation:replace', text),
  setInteractive: (interactive) => ipcRenderer.send('island:interactive', interactive),
  onSettings: subscribe('settings:changed'),
  onBubble: subscribe('bubble:update'),
});
