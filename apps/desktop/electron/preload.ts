// electron/preload.ts
const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_CHANNELS = new Set([
  'kyro:status',
  'kyro:command',
  'kyro:cursor-update',
  'kyro:cursor-hide',
  'kyro:cursor-render',
  'kyro:cursor-bay-state',
  'kyro:computer-stop',
  'kyro:notch-update',
  'kyro:notch-level',
  'kyro:notch-render',
  'kyro:notch-action',
  'kyro:notch-move',
  'kyro:notch-toggle',
  'kyro:notch-state',
  'kyro:notch-bay-rect',
  'kyro:window-control',
  'kyro:register-shortcuts',
  'kyro:shortcut-fired',
]);

const ALLOWED_INVOKE_CHANNELS = new Set([
  'kyro:get-cursor-home',
  'kyro:get-notch-state',
]);

// Expose safe Electron APIs to renderer process via window.electronAPI
contextBridge.exposeInMainWorld('electronAPI', {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getPlatform: () => ipcRenderer.invoke('app:platform'),
  invoke: (channel: string, ...args: any[]) => {
    if (!ALLOWED_INVOKE_CHANNELS.has(channel)) return Promise.resolve(null);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, listener: (...args: any[]) => void) => {
    if (!ALLOWED_CHANNELS.has(channel)) return () => {};
    const wrapped = (_event: any, ...args: any[]) => listener(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  send: (channel: string, ...args: any[]) => {
    if (!ALLOWED_CHANNELS.has(channel)) return;
    ipcRenderer.send(channel, ...args);
  },
});
