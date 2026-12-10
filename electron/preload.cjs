const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("inkwellDesktop", {
  platform: process.platform,
  isDesktopApp: true,
  readStore: () => ipcRenderer.sendSync("inkwell:read-store"),
  writeStore: (patch) => ipcRenderer.send("inkwell:write-store", patch),
});
