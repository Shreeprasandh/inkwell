const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("inkwellDesktop", {
  platform: process.platform,
  isDesktopApp: true,
});
