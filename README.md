# I/O

Shop owner on a Windows computer: start with [SETUP.md](SETUP.md). To have Codex walk you through that setup, copy the prompt in [CODEX_SETUP.md](CODEX_SETUP.md).

**Input vs Output.** A tiny trading-terminal strip that gamifies work.

```
I/O   +4.00
```

The strip is a glass widget on the right, meant to sit on a Mac or Windows desktop. **I/O** clocks you in and out. Hover it to see Clock in or Clock out. The three squares above the strip stay gray until you clock in. Then they bounce back and forth at one tempo and change color. The numbers are the shared book: green is Square money collected, red is wages. A thin bar under them shows which side is winning, green from the left and red from the right. A change flashes only `+$200` or `−$20`. Collapse it to just **I/O**. **+** opens points and Settings. **Settings** is the company. Join takes a code. Create takes a name and spins up a code that is also an invite link. Once you are in, the company name replaces the word Company, and the code sits on the right. The person who created the company can open **Change**, see everyone, and set what each person makes per hour. When Square is connected, those rates come from Square. A collected invoice flashes green. Wages flash red. A sent invoice flashes blue.
- A paid invoice, like `+$200`, is money in. Wages are money out.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5000. Each PC links to one person, then **I/O** clocks that person in and out. The green and red numbers stay the whole business.

Shop PC test, including the Windows start script: [TESTING.md](TESTING.md).

```bash
npm run build
npm start
```

A paid hour is a real hour. Wages, collected money, the rate, and the company are written to `data/io-state.json` (or `DATA_DIR`) and survive a restart. Copy `.env.example` for Square and the port. `GET /api/health` is the process check.

## Push to your empty GitHub repo

```bash
# from this folder
git init -b main
git add -A
git commit -m "Initial commit: I/O trading-terminal work HUD"
git remote add origin https://github.com/Ferxxo-pa/I-O.git
git push -u origin main
```

## Square

Put a production Square access token in `SQUARE_ACCESS_TOKEN`. Square then sets each person's rate, and Change shows those rates instead of asking for them again. Each person picks their own name from that Square team. **I/O** opens and closes that person's timecard at their Square job and wage, at a location they are assigned to. Every open wage still adds into the one red number, and collected invoices stay the one green number. Every 15 seconds the app also reads open timecards, so a clock-in made in Square joins the same total.

Every 15 seconds it checks invoices. The first check remembers invoices that already exist so history is not replayed. After that, and on the webhook, a new invoice counts even if the process restarted while it was paid:

- Sent to a customer (unpaid or paid) → **+1** point
- Paid → a floating **+$200** (or whatever was collected)

Subscribe Square webhooks to `POST /api/square/webhook` for `invoice.published`, `invoice.payment_made`, `labor.timecard.created`, and `labor.timecard.updated`. Set `SQUARE_WEBHOOK_SIGNATURE_KEY` plus `SQUARE_WEBHOOK_NOTIFICATION_URL` to that exact URL. A timecard opened in Square still counts that person's wage here.

Square does not publish a customer-messages API. Points follow invoices you send, which is the outbound message Square records.

## Live book

The corner strip reads Ez Designs' ez-ledger feed, `GET /functions/v1/io-feed`. Set `EZ_LEDGER_IO_FEED_URL` and `EZ_LEDGER_IO_FEED_TOKEN` in `.env`. The token stays on the server and is not written to the repo. Polling defaults to 15 seconds (`EZ_LEDGER_IO_FEED_POLL_MS`). With the token unset, the strip uses the example book and the tests still run.

Today's target is `effective_target_cents` from that feed (the $1,813 open-day baseline plus surprise hits Finance logs). While the feed is live, Square invoice dollars are not added again.

The strip ticks only while at least one Square timecard is open. With nobody clocked in it dims, the shift clock stops, and charges that arrive are marked off-hours until the next shift. Open timecards show the team member's name from Square, not the wage title.

`?hud=live`, `?hud=surprise`, `?hud=paused`, and `?hud=win` preview the four states. Add `?still=1` to hold motion, and `?boom=sale`, `?boom=surprise`, or `?boom=level` to hold an impact.

## Windows tray

On the shop PC the strip can live in the system tray. Click the icon to show or hide the always-on-top strip. Right-click for Show Strip, Hide Strip, and Quit. Setup is in [desktop/README.md](desktop/README.md).

```bash
npm run build
npm run desktop:install
npm run desktop
```

## Presence

Phones clock in from a Shortcuts or MacroDroid automation, with no extra app and no hardware. The day, the green and gray dots, the day streak, and the week under the flame all read that same punch log. Square can mirror accepted punches and stays the source of truth for hours. See `docs/presence-phone-automations.md` and `docs/presence-clock.md`.

## Go live

One spare computer at the shop or at home is the server. Employee computers and phones open its free HTTPS address (Cloudflare Tunnel or Tailscale Funnel). No router ports are opened. A cloud VM is the free fallback, and Railway or Fly is the paid one. The steps, the backup, and what happens when the power or the internet drops are in `docs/go-live.md`.

`GET /api/health` stays `{ ok: true }` when the process is up. `ready` is the setup checklist, and `checks` is one line each. The same list is under **+ → Ready**. `scope` is the company id and the Square location id (or `local`). Every level and closed day is stored on that pair. There is no second login.

On the central server:

1. Follow `docs/go-live.md`. Leave `VITE_IO_SERVER_URL` unset so the strip and the API are the same host.
2. Copy `.env.example` to `.env`. Do not commit `.env`. `DATA_DIR` must be a disk that survives a restart.
3. Set `SQUARE_ACCESS_TOKEN` and `SQUARE_LOCATION_ID`. The token stays on the server.
4. Point Square webhooks at `POST /api/square/webhook` for `invoice.published`, `invoice.payment_made`, `labor.timecard.created`, and `labor.timecard.updated`. Set `SQUARE_WEBHOOK_SIGNATURE_KEY` and `SQUARE_WEBHOOK_NOTIFICATION_URL` to that exact URL. Ready stays open until a signed delivery arrives.
5. Create the company, set the shop PIN, and set each person's hourly rate. When Square is connected, Square keeps the rates. This app never writes wages back.
6. Set **Week target** (default $2,900) and **Rent / month**. The bar uses that target after materials and fees: $2,900 × 84% is $2,436. Check **Rent included** only when rent is already inside the week target. Otherwise the week's share of rent is added. The cushion never changes pay.
7. Each person clocks in under their own name. **Own login** is the share of the roster that has clocked.
8. Open **+**. The strip is one week, Monday through Sunday, and it stays 232×79. Under halfway the line is `$X so far`. Past halfway it is `NN% to cover`, rotating with `Over the hump`. When about one median sale is left it says `One sale away`. A covered week turns the whole strip green and says `Covered. Now profit.` The strip shows `+$X over` past the target. The menu is one left-aligned column, the same 232px width, inset 9px so its bar lines up with the strip. Opening **+** replaces nothing on the closed strip: that strip stays 232×79. The top of the open menu is one copy of that card: I/O, a work line, + and ‹, then the full-width green|red bar with `+$` collected on the left and `−$` still needed on the right. The work line uses that same net target. Below half of it the line is `Hardly working`. At half or past it, `Working hard`. A covered week says `Working harder`. There is no second bar. Under the card, a gold bar fills with the same share of the week as the green bar, labeled `Level N` and `Level N+1` in the same size. Level 2 is two covered weeks, then 4, 8, 13, and 26. Under the gold bar, the level labels share one row and the streak sits directly under them: an orange flame, a bold day count, and the label `day streak`. Zero is a gray flame. The clock control sits next to the gear. On that top card, + sits tight against ‹. The gear opens Settings, the PIN, Levels, and rent. The cushion still fills the bar in the background. One sale puts at most $870 on the bar. The rest waits in the cushion, up to $2,900, for 4 weeks. The cushion can fill at most half the bar, and the week counts as covered only when your own sales are at least half the target. Sales land on the Square payment date. Real per-job materials replace the 13% when Square sends them.

`npm test` and `npm run check` should pass before you leave it running.
