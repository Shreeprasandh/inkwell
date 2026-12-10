const { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, utilityProcess } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

function getStorePath() {
  return path.join(app.getPath("userData"), "inkwell-data.json");
}

function readDesktopStore() {
  try {
    const raw = fs.readFileSync(getStorePath(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDesktopStore(next) {
  try {
    const file = getStorePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to write desktop store:", err);
  }
}

ipcMain.on("inkwell:read-store", (event) => {
  event.returnValue = readDesktopStore();
});

ipcMain.on("inkwell:write-store", (_event, patch) => {
  if (!patch || typeof patch !== "object") return;
  const current = readDesktopStore();
  writeDesktopStore({ ...current, ...patch });
});

const isDev = process.env.ELECTRON_DEV === "1";
let mainWindow = null;
let serverProc = null;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 3199;
      srv.close(() => resolve(port));
    });
  });
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error("Inkwell server failed to start in time."));
        } else {
          setTimeout(ping, 120);
        }
      });
      req.setTimeout(1000, () => req.destroy());
    };
    ping();
  });
}

async function startStandaloneServer() {
  stopServer();
  const port = await findFreePort();
  const basePath = app.isPackaged
    ? path.join(process.resourcesPath, "standalone")
    : path.join(__dirname, "..", ".next", "standalone");
  const serverScript = path.join(basePath, "server.js");

  const proc = utilityProcess.fork(serverScript, [], {
    cwd: basePath,
    serviceName: "Inkwell Server",
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const stderrLines = [];
  if (proc.stderr) {
    proc.stderr.on("data", (chunk) => {
      stderrLines.push(String(chunk));
      if (stderrLines.length > 20) stderrLines.shift();
    });
  }

  proc.on("exit", (code) => {
    if (serverProc === proc) serverProc = null;
    if (code && code !== 0 && stderrLines.length > 0) {
      console.error("Inkwell server exited:", stderrLines.join(""));
    }
  });
  serverProc = proc;

  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  return url;
}

async function createWindow() {
  const targetUrl = isDev ? "http://127.0.0.1:3000" : await startStandaloneServer();
  const allowedOrigin = new URL(targetUrl).origin;

  nativeTheme.themeSource = "dark";
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    autoHideMenuBar: true,
    title: "INKWELL — ASCII Arcade",
    backgroundColor: "#070707",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(targetUrl);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function stopServer() {
  if (serverProc) {
    serverProc.kill();
    serverProc = null;
  }
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app
    .whenReady()
    .then(() => {
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
        const allowed = permission === "clipboard-read" || permission === "clipboard-sanitized-write";
        callback(allowed);
      });
      return createWindow();
    })
    .catch((err) => {
      dialog.showErrorBox("Inkwell Startup Error", err instanceof Error ? err.message : String(err));
      stopServer();
      app.quit();
    });
}

app.on("window-all-closed", () => {
  stopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", stopServer);

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow().catch((err) => {
      dialog.showErrorBox("Inkwell Error", err instanceof Error ? err.message : String(err));
    });
  }
});
