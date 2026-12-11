# I/O on the Windows tray

The strip sits in the system tray, in the overflow area next to the clock. Click the icon to show or hide the frameless, always-on-top corner strip. Right-click for **Show Strip**, **Hide Strip**, and **Quit I/O**. Closing the window hides it. Quit is the way out.

On Windows the app also registers itself to start at login, hidden, so a reboot comes back to the tray.

## Build

From the repo root, on the shop computer:

```bash
npm install
npm run build
npm run desktop:install
npm run desktop
```

`npm run build` writes `dist/index.js`. The tray app starts that process, then opens the strip. If you have not built yet, it falls back to `npx tsx server/index.ts`.

`npm run desktop:install` installs Electron into `desktop/`. It is not part of the shop server's dependencies.

## Useful variables

- `IO_SERVER_URL` — open this origin instead of starting a server. Example: `http://127.0.0.1:5000`.
- `IO_TRAY_SPAWN=0` — do not start a server. Use this with `IO_SERVER_URL` when I/O is already running.
- `--hidden` — start in the tray without showing the strip. The login entry uses this.

Square and the ez-ledger feed still come from the root `.env`. The tray process inherits that environment when it spawns the server.
