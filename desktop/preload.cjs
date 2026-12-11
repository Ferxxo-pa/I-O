const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ioDesktop", {
  hide: () => ipcRenderer.send("io:hide"),
  quit: () => ipcRenderer.send("io:quit"),
  toggle: () => ipcRenderer.send("io:toggle"),
});
