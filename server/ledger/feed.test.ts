import assert from "node:assert/strict";
import { ShopGate } from "@shared/gate.ts";
import { previewHud } from "@shared/hud.ts";
import {
  DEFAULT_IO_FEED_URL,
  dedupeSales,
  fallbackFeed,
  feedError,
  ioFeedEndpoint,
  ioFeedSettings,
  parseIoFeed,
  readTargets,
  type IoFeed,
} from "@shared/ioFeed.ts";
import { earnEngine } from "../clock/engine.ts";
import { pullIoFeed } from "../ledger/feed.ts";
import { shopGate } from "../ledger/gate.ts";
import {
  clearTeamNames,
  preferPersonName,
  rememberTeamMembers,
  resolveTimecardNames,
} from "../ledger/names.ts";

const at = Date.parse("2026-12-11T18:00:00.000Z");
const base = fallbackFeed(at);
const day = base.date;

function withSurprise(feed: IoFeed, expenseCents = 10_000): IoFeed {
  const surprise = {
    id: "oh-shit",
    amount_cents: 34_000,
    occurred_at: `${day}T22:30:00.000Z`,
    day,
    source: "manual",
    category: "surprise",
    is_surprise: true,
    paid_via: "card",
    status: "PAID",
    note: "compressor",
  };
  const afterHours = {
    id: "after-hours",
    amount_cents: expenseCents,
    occurred_at: `${day}T23:10:00.000Z`,
    day,
    source: "manual",
    category: "fee",
    is_surprise: false,
    paid_via: "card",
    status: "PAID",
    note: "off hours",
  };
  return parseIoFeed({
    ...feed,
    today: {
      ...feed.today,
      expenses_cents: feed.today.expenses_cents + surprise.amount_cents + expenseCents,
      surprise_expenses_cents: 34_000,
      effective_target_cents: feed.today.baseline_target_cents + 34_000,
      remaining_to_target_cents: feed.today.remaining_to_target_cents + 34_000,
    },
    week: {
      ...feed.week,
      surprise_expenses_cents: 34_000,
      effective_target_cents: feed.week.baseline_target_cents + 34_000,
    },
    expenses: [...feed.expenses, surprise, afterHours],
    surprise_expenses: [surprise],
  });
}

const parsed = parseIoFeed(JSON.parse(JSON.stringify(base)));
assert.equal(parsed.timezone, "America/Chicago");
assert.equal(parsed.today.baseline_target_cents, 181_300);
assert.equal(parsed.sales.length, 4);
const duplicated = parseIoFeed({
  ...base,
  sales: [...base.sales, { ...base.sales[0], source: "cash" }, { ...base.sales[1], source: "online" }],
});
assert.equal(duplicated.sales.length, 4);
assert.equal(
  dedupeSales(duplicated.sales).reduce((sum, sale) => sum + sale.amount_cents, 0),
  120_100,
);
assert.throws(() => parseIoFeed({ hello: "no" }), /did not match/);

const targets = readTargets(withSurprise(base));
assert.equal(targets.baselineCents, 181_300);
assert.equal(targets.surpriseCents, 34_000);
assert.equal(targets.effectiveCents, 215_300);
assert.equal(targets.effectiveCents, targets.baselineCents + targets.surpriseCents);

const settings = ioFeedSettings({});
assert.equal(settings.url, DEFAULT_IO_FEED_URL);
assert.equal(settings.token, "");
assert.equal(settings.pollMs, 15_000);
assert.equal(ioFeedSettings({ EZ_LEDGER_IO_FEED_POLL_MS: "1000" }).pollMs, 15_000);
assert.equal(ioFeedSettings({ EZ_LEDGER_IO_FEED_POLL_MS: "20000", EZ_LEDGER_IO_FEED_URL: "https://example.test/io-feed" }).url, "https://example.test/io-feed");
assert.equal(ioFeedEndpoint(DEFAULT_IO_FEED_URL, "2026-12-11"), `${DEFAULT_IO_FEED_URL}?date=2026-12-11`);
assert.equal(feedError(401).includes("secret"), false);

const gate = new ShopGate();
const crew = [{ id: "ez", name: "Ezven", startedAt: at - (5 * 3600 + 12 * 60 + 40) * 1000 }];
assert.equal(gate.apply(base, at, true).length, 0);
gate.syncCrew(crew, at, true);
let hud = gate.present({ level: 2, levelPct: 46, streak: 4 });
assert.equal(hud.mode, "live");
assert.equal(hud.ticking, true);
assert.equal(hud.clockedInCount, 1);
assert.equal(hud.baselineTargetCents, 181_300);
assert.equal(hud.effectiveTargetCents, 181_300);
assert.equal(hud.headline, "$612 to go");
assert.equal(hud.moneyInLabel, "+$1,201.00");
assert.equal(hud.moneyOutLabel, "-$589.00");
assert.equal(hud.crew[0]?.name, "Ezven");
assert.equal(hud.crew[0]?.initials, "E");
assert.equal(hud.levelLabel, "Lv 2");
assert.ok(hud.elapsedMs >= (5 * 3600 + 12 * 60 + 40) * 1000 - 1000);

const pausedAt = at + 90_000;
gate.syncCrew([], pausedAt, true);
hud = gate.present({ level: 2, levelPct: 46, streak: 4 });
assert.equal(hud.mode, "paused");
assert.equal(hud.ticking, false);
assert.equal(hud.pausedLabel, "PAUSED · 0 CLOCKED IN");
assert.equal(hud.clockedInCount, 0);
assert.equal(hud.crew[0]?.in, false);
assert.equal(gate.blocksTicks(), true);
const frozen = hud.elapsedMs;
hud = gate.present({ level: 2, levelPct: 46, streak: 4 });
assert.equal(hud.elapsedMs, frozen);

const hit = withSurprise(base);
assert.equal(gate.apply(hit, pausedAt + 1_000, true).length, 0);
hud = gate.present({ level: 2, levelPct: 46, streak: 4 });
assert.equal(hud.mode, "paused");
assert.equal(hud.queuedLabel, "OFF-HOURS QUEUED");
assert.equal(hud.effectiveTargetCents, 181_300);
assert.equal(hud.moneyOutLabel, "-$589.00");
assert.equal(hud.baselineTargetCents, 181_300);
const queued = gate.queuedCharges();
assert.equal(queued.length, 2);
assert.ok(queued.some((row) => row.kind === "surprise" && row.amountCents === 34_000));
assert.ok(queued.some((row) => row.kind === "expense" && row.id === "after-hours"));

const openAt = pausedAt + 5_000;
gate.syncCrew([{ id: "ez", name: "Ezven Galarraga", startedAt: openAt }], openAt, true);
hud = gate.present({ level: 2, levelPct: 40, streak: 4 });
assert.equal(hud.mode, "surprise");
assert.equal(hud.ticking, true);
assert.equal(hud.queuedCount, 0);
assert.equal(hud.baselineTargetCents, 181_300);
assert.equal(hud.effectiveTargetCents, 215_300);
assert.equal(hud.surpriseLabel, "+$340 SURPRISE HIT");
assert.equal(hud.targetMovedLabel, "target moved +$340");
assert.equal(hud.headline, "$952 to go");
assert.equal(hud.moneyOutLabel, "-$1,029.00");
assert.equal(hud.dailyTargetLabel, "$2,153");
assert.equal(hud.boom, "surprise");
assert.equal(hud.crew[0]?.name, "Ezven Galarraga");
assert.equal(hud.crew[0]?.initials, "EG");
assert.ok(hud.dailyMarkerPct > 90);

const replay = gate.apply(hit, openAt + 1_000, true);
assert.equal(replay.length, 0);
assert.equal(gate.queuedCharges().length, 0);

const won = new ShopGate();
won.apply(base, at, true);
won.syncCrew(crew, at, true);
const wonFeed = parseIoFeed({
  ...base,
  today: {
    ...base.today,
    collected_cents: 200_000,
    net_collected_cents: 200_000,
    remaining_to_target_cents: 0,
  },
});
assert.equal(won.apply(wonFeed, at + 2_000, true).length, 0);
hud = won.present({ level: 2, levelPct: 100, streak: 5 });
assert.equal(hud.mode, "win");
assert.equal(hud.levelUp, true);
assert.equal(hud.streakBump, true);
assert.equal(hud.overCents, 18_700);
assert.equal(hud.headline, "+$187 over");
assert.equal(hud.dailyFillPct, 100);
assert.ok(hud.dailyMarkerPct < 100);
assert.equal(hud.boom, "level");

const quiet = new ShopGate();
quiet.apply(base, at, false);
assert.equal(quiet.ownsSales(), false);
assert.equal(quiet.blocksTicks(), false);
const preview = previewHud("paused");
assert.equal(preview.pausedLabel, "PAUSED · 0 CLOCKED IN");
assert.equal(preview.queuedLabel, "OFF-HOURS QUEUED");
assert.equal(previewHud("live").headline, "$612 to go");
assert.equal(previewHud("live").moneyInLabel, "+$1,201.00");
assert.equal(previewHud("surprise").surpriseLabel, "+$340 SURPRISE HIT");
assert.equal(previewHud("win").headline, "+$142 over");
assert.equal(previewHud("win").moneyInLabel, "+$2,240.00");
assert.equal(previewHud("win", "level").boom, "level");

const cards = resolveTimecardNames(
  [
    { personId: "TM1", name: "Bar", timecardId: "c1" },
    { personId: "TM2", name: "Square", timecardId: "c2" },
    { personId: "TM3", name: "Hourly", timecardId: "c3" },
  ],
  [
    { id: "TM1", given_name: "Ezven", family_name: "Galarraga" },
    { id: "TM2", given_name: "Alex", family_name: "Rivera" },
    { id: "TM3", given_name: "Jordan", family_name: "Lee" },
  ],
);
assert.equal(cards[0]?.name, "Ezven Galarraga");
assert.equal(cards[1]?.name, "Alex Rivera");
assert.equal(cards[2]?.name, "Jordan Lee");
assert.equal(preferPersonName("Ezven Galarraga", "Bar", "Bar"), "Ezven Galarraga");
assert.equal(preferPersonName("Square", "Ada Lovelace"), "Ada Lovelace");
clearTeamNames();
rememberTeamMembers([{ id: "TM9", given_name: "Sam", family_name: "Diaz" }]);
assert.equal(resolveTimecardNames([{ personId: "TM9", name: "Square" }], [{ id: "TM9", given_name: "Sam", family_name: "Diaz" }])[0]?.name, "Sam Diaz");

let called = false;
const offline = await pullIoFeed(
  { url: DEFAULT_IO_FEED_URL, token: "", pollMs: 15_000 },
  undefined,
  async () => {
    called = true;
    return new Response("no", { status: 500 });
  },
);
assert.equal(called, false);
assert.equal(offline.today.baseline_target_cents, 181_300);

let authorization = "";
const secret = "super-secret-token";
await assert.rejects(
  pullIoFeed({ url: "https://example.test/io-feed", token: secret, pollMs: 15_000 }, "2026-12-11", async (url, init) => {
    authorization = String((init?.headers as { Authorization?: string } | undefined)?.Authorization ?? "");
    assert.equal(url, "https://example.test/io-feed?date=2026-12-11");
    return new Response("no", { status: 401 });
  }),
  (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, "io-feed request failed (401)");
    assert.equal(err.message.includes(secret), false);
    return true;
  },
);
assert.equal(authorization, `Bearer ${secret}`);

shopGate.reset();
earnEngine.reset();
shopGate.arm();
const before = earnEngine.getState().session.collectedCents;
const ingested = earnEngine.ingestSquareInvoice({
  id: "inv_feed_dup",
  status: "PAID",
  centsPaid: 20_000,
  sent: false,
  collected: true,
});
assert.deepEqual(ingested, { sale: false, points: false });
assert.equal(earnEngine.getState().session.collectedCents, before);
const again = earnEngine.ingestSquareInvoice({
  id: "inv_feed_dup",
  status: "PAID",
  centsPaid: 20_000,
  sent: false,
  collected: true,
});
assert.equal(again.sale, false);
assert.equal(earnEngine.getState().session.collectedCents, before);
shopGate.reset();

console.log("io-feed ok");
