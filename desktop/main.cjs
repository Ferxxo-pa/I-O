const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {
  buildTrayMenu,
  browserWindowOptions,
  loginItemSettings,
  serverUrl,
  shouldSpawnServer,
  startsHidden,
} = require("./shell.cjs");

const root = path.resolve(__dirname, "..");
const url = serverUrl(process.env);
let windowRef = null;
let tray = null;
let child = null;
let visible = false;

function place(win) {
  const area = screen.getPrimaryDisplay().workArea;
  const [width, height] = win.getSize();
  win.setPosition(Math.round(area.x + area.width - width - 12), Math.round(area.y + area.height - height - 12));
}

function rebuildMenu() {
  if (!tray) return;
  const template = buildTrayMenu({ visible }).map((item) => {
    if (item.id === "toggle") return { ...item, click: () => toggle() };
    if (item.id === "quit") return { ...item, click: () => app.quit() };
    return { type: "separator" };
  });
  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(visible ? "Hide I/O strip" : "Show I/O strip");
}

function showStrip() {
  if (!windowRef) return;
  place(windowRef);
  windowRef.show();
  windowRef.setAlwaysOnTop(true, "floating");
  visible = true;
  rebuildMenu();
}

function hideStrip() {
  windowRef?.hide();
  visible = false;
  rebuildMenu();
}

function toggle() {
  if (visible) hideStrip();
  else showStrip();
}

function spawnServer() {
  const dist = path.join(root, "dist", "index.js");
  if (fs.existsSync(dist)) {
    child = spawn(process.execPath, [dist], {
      cwd: root,
      env: process.env,
      stdio: "ignore",
      windowsHide: true,
    });
  } else {
    const command = process.platform === "win32" ? "npx.cmd" : "npx";
    child = spawn(command, ["tsx", "server/index.ts"], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "development" },
      stdio: "ignore",
      windowsHide: true,
      shell: process.platform === "win32",
    });
  }
  child.on("exit", () => {
    child = null;
  });
}

async function waitForServer() {
  const health = new URL("/api/health?probe=1", url);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const res = await fetch(health);
      if (res.ok) return;
    } catch {
      // The shop process is still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

function createWindow() {
  const options = browserWindowOptions();
  const win = new BrowserWindow({
    ...options,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true);
  win.on("close", (event) => {
    if (app.isQuitting) return;
    event.preventDefault();
    hideStrip();
  });
  void win.loadURL(`${url.replace(/\/$/, "")}/?tray=1`);
  return win;
}

app.whenReady().then(async () => {
  const login = loginItemSettings(process.platform);
  if (login) app.setLoginItemSettings(login);
  if (shouldSpawnServer(process.env)) spawnServer();
  await waitForServer();
  windowRef = createWindow();
  const icon = nativeImage.createFromPath(path.join(__dirname, "icon.png"));
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.on("click", () => toggle());
  tray.on("double-click", () => toggle());
  ipcMain.on("io:hide", () => hideStrip());
  ipcMain.on("io:toggle", () => toggle());
  ipcMain.on("io:quit", () => app.quit());
  visible = false;
  rebuildMenu();
  if (!startsHidden(process.argv)) showStrip();
});

app.on("before-quit", () => {
  app.isQuitting = true;
  if (child && !child.killed) child.kill();
});

app.on("window-all-closed", (event) => {
  event.preventDefault();
});
