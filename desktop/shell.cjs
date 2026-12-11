/** Tray menu and window flags. No Electron import, so tests can load this file. */

function buildTrayMenu({ visible }) {
  return [
    { id: "toggle", label: visible ? "Hide Strip" : "Show Strip" },
    { type: "separator" },
    { id: "quit", label: "Quit I/O" },
  ];
}

function browserWindowOptions() {
  return {
    width: 480,
    height: 680,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    show: false,
    hasShadow: false,
  };
}

/** Windows login item. Other platforms skip it. Hidden so a reboot stays in the tray. */
function loginItemSettings(platform) {
  if (platform !== "win32") return null;
  return { openAtLogin: true, args: ["--hidden"] };
}

function serverUrl(env) {
  const raw = env.IO_SERVER_URL?.trim();
  return raw || "http://127.0.0.1:5000";
}

function shouldSpawnServer(env) {
  if (env.IO_TRAY_SPAWN === "0") return false;
  if (env.IO_SERVER_URL?.trim()) return false;
  return true;
}

function startsHidden(argv) {
  return argv.includes("--hidden");
}

module.exports = {
  buildTrayMenu,
  browserWindowOptions,
  loginItemSettings,
  serverUrl,
  shouldSpawnServer,
  startsHidden,
};
