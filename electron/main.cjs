const { app, BrowserWindow, nativeTheme, shell, utilityProcess } = require("electron");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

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

  // Run Next.js in Electron's utility process (backed by Inkwell Helper.app with LSUIElement=1)
  // so macOS never spawns a duplicate "exec" Dock icon for Contents/MacOS/Inkwell.
  const proc = utilityProcess.fork(serverScript, [], {
    cwd: basePath,
    serviceName: "Inkwell Server",
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      NODE_ENV: "production",
    },
    stdio: "ignore",
  });
  proc.on("exit", () => {
    if (serverProc === proc) serverProc = null;
  });
  serverProc = proc;

  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url);
  return url;
}

async function createWindow() {
  const targetUrl = isDev ? "http://127.0.0.1:3000" : await startStandaloneServer();

  nativeTheme.themeSource = "dark";
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 680,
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

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  stopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", stopServer);

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
