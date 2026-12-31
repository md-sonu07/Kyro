const { contextBridge, ipcRenderer } = require("electron");
const ALLOWED_CHANNELS = /* @__PURE__ */ new Set([
  "kyro:status",
  "kyro:voice-toggle",
  "kyro:command",
  "kyro:cursor-update",
  "kyro:cursor-hide",
  "kyro:cursor-render",
  "kyro:computer-stop",
  "kyro:notch-update",
  "kyro:notch-render",
  "kyro:notch-action"
]);
contextBridge.exposeInMainWorld("electronAPI", {
  getVersion: () => ipcRenderer.invoke("app:version"),
  getPlatform: () => ipcRenderer.invoke("app:platform"),
  on: (channel, listener) => {
    if (!ALLOWED_CHANNELS.has(channel)) return () => {
    };
    const wrapped = (_event, ...args) => listener(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  send: (channel, ...args) => {
    if (!ALLOWED_CHANNELS.has(channel)) return;
    ipcRenderer.send(channel, ...args);
  }
});
//# sourceMappingURL=preload.js.map
