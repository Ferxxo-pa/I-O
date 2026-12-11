import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shell = require("../desktop/shell.cjs") as {
  buildTrayMenu: (input: { visible: boolean }) => Array<{ id?: string; label?: string; type?: string }>;
  browserWindowOptions: () => {
    frame: boolean;
    transparent: boolean;
    alwaysOnTop: boolean;
    skipTaskbar: boolean;
    resizable: boolean;
  };
  loginItemSettings: (platform: string) => { openAtLogin: boolean; args: string[] } | null;
  serverUrl: (env: Record<string, string | undefined>) => string;
  shouldSpawnServer: (env: Record<string, string | undefined>) => boolean;
  startsHidden: (argv: string[]) => boolean;
};

const shown = shell.buildTrayMenu({ visible: true });
assert.equal(shown[0]?.label, "Hide Strip");
assert.equal(shown[1]?.type, "separator");
assert.equal(shown[2]?.label, "Quit I/O");
assert.equal(shell.buildTrayMenu({ visible: false })[0]?.label, "Show Strip");

const windowOptions = shell.browserWindowOptions();
assert.equal(windowOptions.frame, false);
assert.equal(windowOptions.transparent, true);
assert.equal(windowOptions.alwaysOnTop, true);
assert.equal(windowOptions.skipTaskbar, true);
assert.equal(windowOptions.resizable, false);

assert.equal(shell.loginItemSettings("linux"), null);
assert.deepEqual(shell.loginItemSettings("win32"), { openAtLogin: true, args: ["--hidden"] });
assert.equal(shell.serverUrl({}), "http://127.0.0.1:5000");
assert.equal(shell.serverUrl({ IO_SERVER_URL: "http://shop:5000" }), "http://shop:5000");
assert.equal(shell.shouldSpawnServer({}), true);
assert.equal(shell.shouldSpawnServer({ IO_SERVER_URL: "http://shop:5000" }), false);
assert.equal(shell.shouldSpawnServer({ IO_TRAY_SPAWN: "0" }), false);
assert.equal(shell.startsHidden(["electron", ".", "--hidden"]), true);
assert.equal(shell.startsHidden(["electron", "."]), false);

console.log("tray ok");
