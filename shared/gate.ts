import type { IoExpense, IoFeed, IoSale } from "./ioFeed";
import { fallbackFeed, readTargets } from "./ioFeed";
import { BIG_SALE_CENTS, emptyHud, initials, presentHud, type BoomKind, type HudCrew, type HudView } from "./hud";

export type GateCrew = {
  id: string;
  name: string;
  startedAt: number;
};

export type GateCharge = {
  id: string;
  kind: "expense" | "surprise";
  amountCents: number;
};

export type GateRoster = { id: string; name: string };

type FreshSale = { id: string; amountCents: number };

/**
 * The strip ticks only while at least one person is clocked in.
 * Charges and surprise hits that land with nobody on the clock wait
 * for the next shift, so the bar does not drain overnight.
 */
export class ShopGate {
  private feed: IoFeed | null = null;
  private source: HudView["source"] = "empty";
  private active = false;
  private strict = false;
  private primed = false;
  private crewSeen = false;
  private released = new Set<string>();
  private queued = new Map<string, GateCharge>();
  private crew: GateCrew[] = [];
  private lastCrew: GateCrew[] = [];
  private frozenElapsedMs = 0;
  private shiftStartedAt: number | null = null;
  private asOf = 0;
  private seenSales = new Set<string>();
  private wasWon = false;
  private boom: BoomKind | null = null;
  private boomNonce = 0;

  reset() {
    this.feed = null;
    this.source = "empty";
    this.active = false;
    this.strict = false;
    this.primed = false;
    this.crewSeen = false;
    this.released.clear();
    this.queued.clear();
    this.crew = [];
    this.lastCrew = [];
    this.frozenElapsedMs = 0;
    this.shiftStartedAt = null;
    this.asOf = 0;
    this.seenSales.clear();
    this.wasWon = false;
    this.boom = null;
    this.boomNonce = 0;
  }

  /** The live feed owns collected dollars. Square invoices must not be added again. */
  arm() {
    this.active = true;
    this.strict = true;
  }

  ownsSales(): boolean {
    return this.active;
  }

  blocksTicks(): boolean {
    return this.strict && this.crew.length < 1;
  }

  useFallback(at: number) {
    this.active = false;
    this.apply(fallbackFeed(at), at, false);
    this.source = "example";
  }

  apply(feed: IoFeed, at: number, active = this.active): FreshSale[] {
    const first = !this.primed;
    this.feed = feed;
    this.asOf = at;
    this.active = active;
    if (active) {
      this.strict = true;
      this.source = "feed";
    } else if (this.source !== "feed") {
      this.source = "example";
    }
    const fresh = this.noteSales(feed.sales);
    const released = this.absorb(feed);
    if (first) this.wasWon = this.winning();
    else this.noteBoom(fresh, released);
    return fresh;
  }

  syncCrew(crew: readonly GateCrew[], at: number, strict: boolean) {
    if (strict) this.strict = true;
    this.asOf = at;
    const next = uniqueCrew(crew);
    if (!this.crewSeen) {
      this.crewSeen = true;
      this.crew = next;
      if (next.length >= 1) {
        this.lastCrew = next;
        this.shiftStartedAt = earliest(next, at);
        this.releaseQueued();
      }
      this.wasWon = this.winning();
      return;
    }
    const wasRunning = this.crew.length >= 1;
    const running = next.length >= 1;
    if (running) this.lastCrew = next;
    let released: GateCharge[] = [];
    if (wasRunning && !running) {
      this.frozenElapsedMs =
        this.shiftStartedAt == null ? this.frozenElapsedMs : Math.max(0, at - this.shiftStartedAt);
    }
    if (!wasRunning && running) {
      released = this.releaseQueued();
      this.shiftStartedAt = earliest(next, at);
    } else if (running) {
      this.shiftStartedAt = earliest(next, this.shiftStartedAt ?? at);
    }
    this.crew = next;
    if (released.length > 0) this.noteBoom([], released);
    else this.wasWon = this.winning();
  }

  queuedCharges(): GateCharge[] {
    return Array.from(this.queued.values());
  }

  present(input: {
    level: number;
    levelPct: number;
    streak: number;
    roster?: readonly GateRoster[];
  }): HudView {
    if (!this.feed) return emptyHud(this.asOf);
    const feed = this.feed;
    const running = this.crew.length >= 1;
    const queuedSurprise = this.queuedCents("surprise");
    const targets = readTargets(feed);
    const todayExpenses = feed.expenses.filter((row) => row.day === feed.date);
    const appliedSurprise = surprisesToday(feed).filter((row) => this.released.has(row.id));
    const expenseIds = new Set(todayExpenses.map((row) => row.id));
    const expenseCents = todayExpenses
      .filter((row) => this.released.has(row.id))
      .reduce((sum, row) => sum + row.amount_cents, 0);
    const extraSurprise = appliedSurprise
      .filter((row) => !expenseIds.has(row.id))
      .reduce((sum, row) => sum + row.amount_cents, 0);
    const faces = facesFor(running, this.crew, this.lastCrew, input.roster ?? []);
    const elapsed =
      running && this.shiftStartedAt != null
        ? Math.max(0, this.asOf - this.shiftStartedAt)
        : this.frozenElapsedMs;
    return presentHud({
      source: this.source,
      running,
      collectedCents: feed.today.net_collected_cents,
      moneyOutCents: expenseCents + extraSurprise + Math.max(0, feed.today.square_fees_cents),
      baselineTargetCents: targets.baselineCents,
      effectiveTargetCents: Math.max(0, targets.effectiveCents - queuedSurprise),
      surpriseCents: appliedSurprise.reduce((sum, row) => sum + row.amount_cents, 0),
      weeklyCollectedCents: feed.week.net_collected_cents,
      weeklyTargetCents: Math.max(0, feed.week.effective_target_cents - queuedSurprise),
      crew: faces,
      clockedInCount: running ? this.crew.length : 0,
      elapsedMs: elapsed,
      asOf: this.asOf,
      queuedCount: this.queued.size,
      queuedCents: this.queuedCharges().reduce((sum, row) => sum + row.amountCents, 0),
      level: input.level,
      levelPct: input.levelPct,
      streak: input.streak,
      boom: this.boom,
      boomNonce: this.boomNonce,
    });
  }

  private noteSales(sales: readonly IoSale[]): FreshSale[] {
    const fresh: FreshSale[] = [];
    for (const sale of sales) {
      if (this.seenSales.has(sale.id)) continue;
      this.seenSales.add(sale.id);
      if (!this.primed || !this.active) continue;
      fresh.push({ id: sale.id, amountCents: sale.amount_cents });
    }
    return fresh;
  }

  private absorb(feed: IoFeed): GateCharge[] {
    const charges = chargesToday(feed);
    if (!this.primed) {
      for (const charge of charges) this.released.add(charge.id);
      this.primed = true;
      return [];
    }
    const running = this.crew.length >= 1;
    const releasedNow: GateCharge[] = [];
    for (const charge of charges) {
      if (this.released.has(charge.id) || this.queued.has(charge.id)) continue;
      if (running) {
        this.released.add(charge.id);
        releasedNow.push(charge);
      } else this.queued.set(charge.id, charge);
    }
    if (running && this.queued.size > 0) releasedNow.push(...this.releaseQueued());
    return releasedNow;
  }

  private releaseQueued(): GateCharge[] {
    const rows = this.queuedCharges();
    this.queued.clear();
    for (const row of rows) this.released.add(row.id);
    return rows;
  }

  private noteBoom(fresh: readonly FreshSale[], released: readonly GateCharge[]) {
    const won = this.winning();
    let kind: BoomKind | null = null;
    if (fresh.some((sale) => sale.amountCents >= BIG_SALE_CENTS)) kind = "sale";
    if (released.some((row) => row.kind === "surprise")) kind = "surprise";
    if (won && !this.wasWon) kind = "level";
    this.wasWon = won;
    if (!kind) return;
    this.boom = kind;
    this.boomNonce += 1;
  }

  private winning(): boolean {
    if (!this.feed || this.crew.length < 1) return false;
    const effective = this.feed.today.effective_target_cents - this.queuedCents("surprise");
    return effective > 0 && this.feed.today.net_collected_cents >= effective;
  }

  private queuedCents(kind: GateCharge["kind"]): number {
    let sum = 0;
    for (const row of this.queuedCharges()) {
      if (row.kind === kind) sum += row.amountCents;
    }
    return sum;
  }
}

function earliest(crew: readonly GateCrew[], fallback: number): number {
  const started = crew.reduce((min, person) => Math.min(min, person.startedAt), Number.POSITIVE_INFINITY);
  return Number.isFinite(started) ? started : fallback;
}

function uniqueCrew(crew: readonly GateCrew[]): GateCrew[] {
  const seen = new Set<string>();
  const out: GateCrew[] = [];
  for (const person of crew) {
    if (!person.id || seen.has(person.id)) continue;
    seen.add(person.id);
    out.push(person);
  }
  return out;
}

function surprisesToday(feed: IoFeed): IoExpense[] {
  const rows =
    feed.surprise_expenses.length > 0 ? feed.surprise_expenses : feed.expenses.filter((row) => row.is_surprise);
  return rows.filter((row) => row.day === feed.date);
}

function chargesToday(feed: IoFeed): GateCharge[] {
  const surpriseIds = new Set(surprisesToday(feed).map((row) => row.id));
  const out: GateCharge[] = [];
  const seen = new Set<string>();
  for (const row of feed.expenses) {
    if (row.day !== feed.date || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({
      id: row.id,
      kind: row.is_surprise || surpriseIds.has(row.id) ? "surprise" : "expense",
      amountCents: row.amount_cents,
    });
  }
  for (const row of surprisesToday(feed)) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ id: row.id, kind: "surprise", amountCents: row.amount_cents });
  }
  return out;
}

function facesFor(
  running: boolean,
  crew: readonly GateCrew[],
  lastCrew: readonly GateCrew[],
  roster: readonly GateRoster[],
): HudCrew[] {
  if (running) {
    return crew.slice(0, 4).map((person) => ({
      id: person.id,
      name: person.name,
      initials: initials(person.name),
      in: true,
    }));
  }
  const source =
    lastCrew.length > 0
      ? lastCrew.map((person) => ({ id: person.id, name: person.name }))
      : roster.map((person) => ({ id: person.id, name: person.name }));
  return source.slice(0, 4).map((person) => ({
    id: person.id,
    name: person.name,
    initials: initials(person.name),
    in: false,
  }));
}
