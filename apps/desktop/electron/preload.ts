// electron/preload.ts
const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_CHANNELS = new Set([
  'kyro:status',
  'kyro:voice-toggle',
  'kyro:command',
  'kyro:cursor-update',
  'kyro:cursor-hide',
  'kyro:cursor-render',
  'kyro:computer-stop',
  'kyro:notch-update',
  'kyro:notch-render',
  'kyro:notch-action',
]);

// Expose safe Electron APIs to renderer process via window.electronAPI
contextBridge.exposeInMainWorld('electronAPI', {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getPlatform: () => ipcRenderer.invoke('app:platform'),
  on: (channel: string, listener: (...args: any[]) => void) => {
    if (!ALLOWED_CHANNELS.has(channel)) return () => {};
    const wrapped = (_event: any, ...args: any[]) => listener(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  send: (channel: string, ...args: any[]) => {
    if (!ALLOWED_CHANNELS.has(channel)) return;
    ipcRenderer.send(channel, ...args);
  }
});
