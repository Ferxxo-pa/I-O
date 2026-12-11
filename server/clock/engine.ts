import {
  DEFAULT_CONFIG,
  DEFAULT_SESSION,
  INPUT_WEIGHTS,
  type AppConfig,
  type AppState,
  type InputType,
  type PersonShift,
  type PrintEvent,
  type Session,
  type SquareLink,
} from "@shared/schema";
import type { InvoiceSnapshot } from "../square/parse";
import { squareConfigured } from "../square/client";
import { closeTimecard, gateSquareMember, openTimecard, type RemoteTimecard } from "../square/labor";
import { getCompany } from "../company";
import { fightBook } from "../fight/book";
import { saleTapeLabel, type FightView } from "@shared/fight";
import { menuLevel } from "@shared/week";
import { emptyPresence, type PresenceView } from "@shared/presence";
import { shopGate } from "../ledger/gate";
import { preferPersonName } from "../ledger/names";
import { createClockAdapter, type ClockAdapter } from "./adapters";
import { withPersonLock } from "./lock";
import { randomUUID } from "crypto";

let clock = () => Date.now();

/** Presence points this at the punch clock so accrual and the punch log share one now. */
export function setEarnClock(fn: (() => number) | null) {
  clock = fn ?? (() => Date.now());
}

function now() {
  return clock();
}

function makeEvent(
  partial: Omit<PrintEvent, "id" | "createdAt"> & { createdAt?: number },
): PrintEvent {
  return {
    id: randomUUID(),
    createdAt: partial.createdAt ?? now(),
    ...partial,
  };
}

/**
 * I/O book.
 * Input accrues while clocked in (time) + manual inputs (prompt/email).
 * Output prints on each completed hour segment — the dopamine fill.
 */
export type RateSource = "default" | "manual" | "square";

export type ClockPerson = {
  id: string;
  name: string;
  hourlyCents: number;
};

export type BookSnapshot = {
  config: AppConfig;
  session: Session;
  shifts: PersonShift[];
  seen: string[];
  squareBootstrapped: boolean;
  rateSource: RateSource;
  square: SquareLink;
};

export class EarnEngine {
  config: AppConfig = { ...DEFAULT_CONFIG };
  session: Session = { ...DEFAULT_SESSION };
  private shifts: PersonShift[] = [];
  events: PrintEvent[] = [];
  square: SquareLink = { connected: false, source: "demo" };
  private adapter: ClockAdapter = createClockAdapter(this.config.clockSource);
  private timer: ReturnType<typeof setInterval> | null = null;
  private seenExternal = new Set<string>();
  private seenOrder: string[] = [];
  private squareBootstrapped = false;
  private rateSource: RateSource = "default";
  private onChange: (() => void) | null = null;
  private viewers = new Set<() => void>();
  private silent = false;
  private presenceProvider: (viewerId: string | null) => PresenceView = () => emptyPresence();

  setBookListener(fn: () => void) {
    this.onChange = fn;
  }

  addChangeListener(fn: () => void): () => void {
    this.viewers.add(fn);
    return () => {
      this.viewers.delete(fn);
    };
  }

  notifyViewers() {
    for (const fn of Array.from(this.viewers)) fn();
  }

  setPresenceProvider(fn: (viewerId: string | null) => PresenceView) {
    this.presenceProvider = fn;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 200);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  setConfig(patch: Partial<AppConfig>) {
    const next = { ...this.config, ...patch };
    if (patch.clockSource && patch.clockSource !== this.config.clockSource) {
      this.adapter = createClockAdapter(patch.clockSource);
    }
    if (patch.hourlyOutputCents !== undefined) this.rateSource = "manual";
    this.config = next;
    this.touch();
  }

  hydrate(snapshot: BookSnapshot) {
    this.silent = true;
    try {
      this.config = { ...DEFAULT_CONFIG, ...snapshot.config };
      this.session = { ...DEFAULT_SESSION, ...snapshot.session };
      this.shifts = (snapshot.shifts ?? []).map((shift) => ({ ...shift }));
      this.square = { ...snapshot.square };
      this.rateSource = snapshot.rateSource;
      this.squareBootstrapped = snapshot.squareBootstrapped;
      this.seenOrder = snapshot.seen.slice(-4000);
      this.seenExternal = new Set(this.seenOrder);
      this.events = [];
      this.adapter = createClockAdapter(this.config.clockSource);
    } finally {
      this.silent = false;
    }
  }

  toPersist(): BookSnapshot {
    return {
      config: { ...this.config },
      session: { ...this.session },
      shifts: this.shifts.map((shift) => ({ ...shift })),
      seen: this.seenOrder.slice(),
      squareBootstrapped: this.squareBootstrapped,
      rateSource: this.rateSource,
      square: { ...this.square },
    };
  }

  isSquareBootstrapped(): boolean {
    return this.squareBootstrapped;
  }

  markSquareBootstrapped() {
    if (this.squareBootstrapped) return;
    this.squareBootstrapped = true;
    this.touch();
  }

  getState(viewerId: string | null = null): AppState {
    const t = now();
    const fight = this.syncFight(t);
    const legacy = this.derive(t);
    const you = viewerId ? this.shifts.find((shift) => shift.personId === viewerId) : undefined;
    const accruedOutputCents =
      legacy.accruedOutputCents +
      this.shifts.reduce((sum, shift) => sum + this.shiftAccrual(shift, t), 0);
    const outputCents =
      this.session.outputCents + this.shifts.reduce((sum, shift) => sum + shift.outputCents, 0);
    const viewerClockedIn = viewerId ? Boolean(you?.clockedIn) : this.session.clockedIn;
    return {
      config: this.config,
      square: { ...this.square },
      session: {
        ...this.session,
        outputCents,
        clockedIn: viewerClockedIn,
        clockedInAt: viewerId ? (you?.clockedInAt ?? null) : this.session.clockedInAt,
        hourSegmentStartedAt: viewerId
          ? (you?.hourSegmentStartedAt ?? null)
          : this.session.hourSegmentStartedAt,
        externalShiftId: viewerId ? (you?.timecardId ?? null) : this.session.externalShiftId,
      },
      events: this.events.slice(0, 40),
      accruedOutputCents,
      inputMs: viewerId && you?.clockedInAt ? Math.max(0, t - you.clockedInAt) : legacy.inputMs,
      msToNextPrint: legacy.msToNextPrint,
      serverNow: t,
      you: {
        id: viewerId,
        name: you?.name ?? null,
        clockedIn: viewerClockedIn,
      },
      fight,
      ops: { ...fightBook.opsView(), crew: this.crewNow() },
      presence: this.presenceOf(viewerId),
      hud: this.hudNow(t, fight),
    };
  }

  shiftOpen(personId: string): boolean {
    return Boolean(this.shifts.find((shift) => shift.personId === personId)?.clockedIn);
  }

  /** Drop presence-owned shifts so a boot can rebuild them from the punch log. */
  dropPresenceShifts(): void {
    this.shifts = this.shifts.filter((shift) => shift.managedBy !== "presence");
  }

  /** A Square wage timecard is left to the older clock. Presence does not take a tap or a phone shift. */
  presenceMayDrive(personId: string): boolean {
    const shift = this.shifts.find((entry) => entry.personId === personId);
    if (shift?.clockedIn && shift.managedBy !== "presence") return false;
    if (!shift?.clockedIn) return true;
    return shift.timecardId == null;
  }

  shiftInfo(personId: string): PersonShift | null {
    const shift = this.shifts.find((entry) => entry.personId === personId);
    return shift ? { ...shift } : null;
  }

  markReview(personId: string, review: "auto_closed" | "stationary" | null): void {
    const existing = this.shifts.find((entry) => entry.personId === personId);
    if (!existing || existing.review === review) return;
    this.upsertShift({ ...existing, review });
  }

  /** Settled plus live cents for one person at `at`. */
  presenceCents(personId: string, at = now()): number {
    const shift = this.shifts.find((entry) => entry.personId === personId);
    if (!shift) return 0;
    return shift.outputCents + this.shiftAccrual(shift, at);
  }

  /**
   * Replace this person's presence shift so the counter equals the punch-log
   * minutes. Repeated calls with the same worked time do not add money.
   */
  syncPresenceShift(input: {
    personId: string;
    name: string;
    hourlyCents: number;
    clockedIn: boolean;
    clockedInAt: number | null;
    holdAt: number | null;
    workedMs: number;
    at: number;
  }): void {
    if (!input.personId || !input.name || !Number.isInteger(input.hourlyCents) || input.hourlyCents <= 0) return;
    if (!this.presenceMayDrive(input.personId)) return;
    const hour = this.config.hourDurationMs;
    const workedMs = Math.max(0, Math.floor(input.workedMs));
    const money = hour > 0 ? Math.floor((workedMs * input.hourlyCents) / hour) : 0;
    const full = hour > 0 ? Math.floor(workedMs / hour) : 0;
    const remainder = hour > 0 ? workedMs % hour : 0;
    const existing = this.shifts.find((shift) => shift.personId === input.personId);
    let outputCents = full * input.hourlyCents;
    let hourSegmentStartedAt: number | null = input.clockedIn ? input.at - remainder : null;
    let holdAt = input.holdAt;
    if (!input.clockedIn || holdAt != null) {
      outputCents = money;
      hourSegmentStartedAt = input.clockedIn ? holdAt : null;
      if (!input.clockedIn) holdAt = null;
    }
    this.upsertShift({
      personId: input.personId,
      name: input.name,
      hourlyCents: input.hourlyCents,
      clockedIn: input.clockedIn,
      clockedInAt: input.clockedIn ? input.clockedInAt : null,
      hourSegmentStartedAt,
      outputCents,
      timecardId: null,
      holdAt,
      managedBy: "presence",
      source: null,
      review: null,
    });
    if (input.clockedIn && !existing?.clockedIn) {
      this.pushEvent(
        makeEvent({
          kind: "clock_in",
          outputCents: 0,
          inputUnits: 0,
          label: "IN",
          createdAt: input.at,
        }),
      );
    } else if (!input.clockedIn && existing?.clockedIn) {
      this.pushEvent(
        makeEvent({
          kind: "clock_out",
          outputCents: 0,
          inputUnits: 0,
          label: "OUT",
          createdAt: input.at,
        }),
      );
    }
  }

  /** Freeze accrual at `at` until the trip is either ignored or becomes a break. */
  holdWork(personId: string, at: number): void {
    const existing = this.shifts.find((shift) => shift.personId === personId);
    if (!existing?.clockedIn || existing.holdAt === at) return;
    this.upsertShift({ ...existing, holdAt: at });
  }

  releaseHold(personId: string): void {
    const existing = this.shifts.find((shift) => shift.personId === personId);
    if (!existing?.clockedIn || existing.holdAt == null) return;
    this.upsertShift({ ...existing, holdAt: null });
  }

  private presenceOf(viewerId: string | null): PresenceView {
    try {
      return this.presenceProvider(viewerId);
    } catch {
      return emptyPresence();
    }
  }

  linkedPersonIds(): string[] {
    return this.shifts.map((shift) => shift.personId);
  }

  private hudNow(t: number, fight: FightView) {
    const squareOn = squareConfigured();
    const pool = (squareOn ? this.shifts.filter((shift) => shift.clockedIn && shift.timecardId) : this.shifts.filter((shift) => shift.clockedIn)).map(
      (shift) => ({
        id: shift.personId,
        name: shift.name,
        startedAt: shift.clockedInAt ?? t,
      }),
    );
    shopGate.syncCrew(pool, t, squareOn || shopGate.ownsSales());
    const filled = fight.week.ownCents + fight.week.cushionUsedCents;
    const step = menuLevel({
      weeksCovered: fight.week.weeksCovered,
      filledCents: filled,
      targetCents: fight.week.targetCents,
      covered: fight.week.covered,
    });
    const roster = getCompany().people.filter((person) => person.status !== "removed");
    return shopGate.present({
      level: step.level,
      levelPct: step.pct,
      streak: fight.streak,
      roster: roster.map((person) => ({ id: person.id, name: person.name })),
    });
  }

  /**
   * Fresh io-feed sales flash the tape. The cents stay on the feed so a Square
   * invoice for the same payment is not added a second time.
   */
  noteLedgerPulse(fresh: Array<{ id: string; amountCents: number }>) {
    let pushed = false;
    for (const sale of fresh) {
      const key = `sale:${sale.id}`;
      if (this.seenExternal.has(key)) continue;
      this.remember(key);
      const amount = Math.max(0, Math.round(sale.amountCents));
      this.pushEvent(
        makeEvent({
          kind: "sale",
          outputCents: amount,
          inputUnits: 0,
          label: saleTapeLabel(amount),
        }),
      );
      pushed = true;
    }
    if (!pushed) this.touch();
  }

  /** Names and clock status only. Dollars and hours stay off the menu. */
  private crewNow(): Array<{ name: string; in: boolean }> {
    const clocked = new Set(this.shifts.filter((shift) => shift.clockedIn).map((shift) => shift.personId));
    return getCompany().people.map((person) => ({
      name: person.name,
      in: clocked.has(person.id),
    }));
  }

  rateSourceName(): "default" | "manual" | "square" {
    return this.rateSource;
  }

  /**
   * Clock one person in. When Square is connected this opens their timecard.
   * Their wage joins every other open shift on the company total.
   */
  async clockInPerson(
    person: ClockPerson,
    at = now(),
    source: "manual" | "phone-geo" | "phone-wifi" | "phone-nfc" = "manual",
  ): Promise<AppState> {
    return withPersonLock(person.id, () => this.clockInNow(person, at, source));
  }

  private async clockInNow(
    person: ClockPerson,
    at = now(),
    source: "manual" | "phone-geo" | "phone-wifi" | "phone-nfc" = "manual",
  ): Promise<AppState> {
    if (!person.id || !person.name || !Number.isInteger(person.hourlyCents) || person.hourlyCents <= 0) {
      throw new Error("That person is not on this business");
    }
    const existing = this.shifts.find((shift) => shift.personId === person.id);
    let timecardId = existing?.timecardId ?? null;
    let hourlyCents = person.hourlyCents;
    if (squareConfigured()) {
      const gate = await gateSquareMember(person.id);
      hourlyCents = gate.hourlyCents;
      timecardId = await openTimecard(person.id, gate.hourlyCents, gate.locationId);
    }
    if (existing?.clockedIn) {
      if (existing.holdAt != null) this.rollHours(Math.min(at, existing.holdAt));
      const current = this.shifts.find((shift) => shift.personId === person.id) ?? existing;
      let hourSegmentStartedAt = current.hourSegmentStartedAt;
      if (current.holdAt != null && hourSegmentStartedAt != null) {
        hourSegmentStartedAt += Math.max(0, at - current.holdAt);
      }
      this.upsertShift({
        ...current,
        name: person.name,
        hourlyCents,
        timecardId: timecardId ?? current.timecardId,
        hourSegmentStartedAt,
        holdAt: null,
      });
      return this.getState(person.id);
    }

    const t = at;
    this.upsertShift({
      personId: person.id,
      name: person.name,
      hourlyCents,
      clockedIn: true,
      clockedInAt: t,
      hourSegmentStartedAt: t,
      outputCents: existing?.outputCents ?? 0,
      timecardId,
      holdAt: null,
      managedBy: null,
      source,
      review: null,
    });
    this.pushEvent(
      makeEvent({
        kind: "clock_in",
        outputCents: 0,
        inputUnits: 0,
        label: "IN",
        createdAt: t,
      }),
    );
    return this.getState(person.id);
  }

  async clockOutPerson(personId: string, at = now()): Promise<AppState> {
    return withPersonLock(personId, () => this.clockOutNow(personId, at));
  }

  private async clockOutNow(personId: string, at = now()): Promise<AppState> {
    const existing = this.shifts.find((shift) => shift.personId === personId);
    if (!existing?.clockedIn) return this.getState(personId);
    if (existing.timecardId && squareConfigured()) {
      await closeTimecard(existing.timecardId, existing.personId);
    }

    const t = at;
    this.rollHours(t);
    const current = this.shifts.find((shift) => shift.personId === personId) ?? existing;
    const settled = this.settleShift(current, t);
    this.upsertShift({
      ...settled,
      clockedIn: false,
      clockedInAt: null,
      hourSegmentStartedAt: null,
      timecardId: null,
      holdAt: null,
    });
    this.pushEvent(
      makeEvent({
        kind: "clock_out",
        outputCents: 0,
        inputUnits: 0,
        label: "OUT",
        createdAt: t,
      }),
    );
    return this.getState(personId);
  }

  /**
   * Drop local shifts whose Square timecard is no longer open.
   * A shift that just opened is left alone so a slow search cannot clock them out.
   */
  closeShiftsExcept(openTimecardIds: Set<string>, at = now()): void {
    for (const shift of [...this.shifts]) {
      if (!shift.clockedIn || !shift.timecardId) continue;
      if (openTimecardIds.has(shift.timecardId)) continue;
      if (shift.clockedInAt && at - shift.clockedInAt < 20_000) continue;
      this.syncRemoteTimecard({
        personId: shift.personId,
        name: shift.name,
        hourlyCents: shift.hourlyCents,
        timecardId: shift.timecardId,
        open: false,
        startedAt: shift.clockedInAt ?? at,
      });
    }
  }

  /** A Square timecard opened or closed somewhere else still joins this book. */
  syncRemoteTimecard(card: RemoteTimecard): void {
    const existing = this.shifts.find((shift) => shift.personId === card.personId);
    if (card.open) {
      const name = preferPersonName(existing?.name, card.name || "Square");
      if (existing?.clockedIn && existing.timecardId === card.timecardId) {
        if (name !== existing.name) this.upsertShift({ ...existing, name });
        return;
      }
      const started = card.startedAt || now();
      const hourly =
        card.hourlyCents > 0
          ? card.hourlyCents
          : (existing?.hourlyCents ?? this.config.hourlyOutputCents);
      this.upsertShift({
        personId: card.personId,
        name,
        hourlyCents: hourly,
        clockedIn: true,
        clockedInAt: existing?.clockedIn ? existing.clockedInAt : started,
        hourSegmentStartedAt: existing?.clockedIn ? existing.hourSegmentStartedAt : started,
        outputCents: existing?.outputCents ?? 0,
        timecardId: card.timecardId,
        holdAt: existing?.holdAt ?? null,
        managedBy: null,
        source: existing?.source ?? null,
        review: existing?.review ?? null,
      });
      if (!existing?.clockedIn) {
        this.pushEvent(
          makeEvent({
            kind: "clock_in",
            outputCents: 0,
            inputUnits: 0,
            label: "IN",
            createdAt: started,
          }),
        );
      }
      return;
    }
    if (!existing?.clockedIn) return;
    const t = now();
    const settled = this.settleShift(existing, t);
    this.upsertShift({
      ...settled,
      clockedIn: false,
      clockedInAt: null,
      hourSegmentStartedAt: null,
      timecardId: null,
      holdAt: null,
    });
    this.pushEvent(
      makeEvent({
        kind: "clock_out",
        outputCents: 0,
        inputUnits: 0,
        label: "OUT",
        createdAt: t,
      }),
    );
  }

  async clockIn(): Promise<AppState> {
    if (this.session.clockedIn) return this.getState();

    const shift = await this.adapter.clockIn();
    const t = now();
    this.session = {
      ...this.session,
      clockedIn: true,
      clockedInAt: t,
      hourSegmentStartedAt: t,
      externalShiftId: shift.externalShiftId,
    };

    this.pushEvent(
      makeEvent({
        kind: "clock_in",
        outputCents: 0,
        inputUnits: 0,
        label: "IN",
        createdAt: t,
      }),
    );

    return this.getState();
  }

  async clockOut(): Promise<AppState> {
    if (!this.session.clockedIn) return this.getState();

    this.settlePartial(now());

    await this.adapter.clockOut();
    const t = now();
    this.session = {
      ...this.session,
      clockedIn: false,
      clockedInAt: null,
      hourSegmentStartedAt: null,
      externalShiftId: null,
    };

    this.pushEvent(
      makeEvent({
        kind: "clock_out",
        outputCents: 0,
        inputUnits: 0,
        label: "OUT",
        createdAt: t,
      }),
    );

    return this.getState();
  }

  recordInput(type: InputType): AppState {
    const weight = INPUT_WEIGHTS[type];
    this.session = {
      ...this.session,
      inputUnits: this.session.inputUnits + weight.units,
    };
    this.pushEvent(
      makeEvent({
        kind: "input",
        outputCents: 0,
        inputUnits: weight.units,
        label: `I +${weight.units}`,
        inputType: type,
      }),
    );
    return this.getState();
  }

  reset(): AppState {
    this.session = { ...DEFAULT_SESSION };
    this.shifts = [];
    this.events = [];
    fightBook.resetDay();
    this.touch();
    return this.getState();
  }

  /** A Square wage replaces whatever was typed in. Square is the rate once it is connected. */
  applyWage(cents: number) {
    if (!Number.isInteger(cents) || cents <= 0) return;
    const changed =
      this.square.source !== "square" ||
      this.rateSource !== "square" ||
      this.config.hourlyOutputCents !== cents;
    this.square = { connected: true, source: "square" };
    this.rateSource = "square";
    if (this.config.hourlyOutputCents !== cents) {
      this.config = { ...this.config, hourlyOutputCents: cents };
    }
    if (changed) this.touch();
  }

  /**
   * A collected Square invoice prints a sale. A sent invoice awards one point.
   * Personal wages stay on the hour clock — the sale is the shared notification.
   */
  ingestSquareInvoice(snapshot: InvoiceSnapshot): { sale: boolean; points: boolean } {
    const points = snapshot.sent ? this.awardMessage(snapshot.id) : false;
    const sale = snapshot.collected
      ? this.celebrateSale(snapshot.id, snapshot.centsPaid, snapshot.title, snapshot.paidAt, snapshot.materialsCents)
      : false;
    return { sale, points };
  }

  /** Remember invoices that already existed so startup does not replay them. */
  markSquareInvoiceSeen(snapshot: InvoiceSnapshot) {
    if (snapshot.sent) this.remember(`msg:${snapshot.id}`);
    if (snapshot.collected) this.remember(`sale:${snapshot.id}`);
  }

  private awardMessage(id: string): boolean {
    const key = `msg:${id}`;
    if (this.seenExternal.has(key)) return false;
    this.remember(key);
    this.session = {
      ...this.session,
      inputUnits: this.session.inputUnits + 1,
    };
    this.pushEvent(
      makeEvent({
        kind: "input",
        outputCents: 0,
        inputUnits: 1,
        label: "+1",
        inputType: "message",
      }),
    );
    return true;
  }

  private celebrateSale(
    id: string,
    cents: number,
    title?: string,
    paidAt?: string,
    materialsCents?: number | null,
  ): boolean {
    const key = `sale:${id}`;
    if (this.seenExternal.has(key)) return false;
    this.remember(key);
    if (shopGate.ownsSales()) return false;
    const amount = Math.max(0, Math.round(cents));
    this.session = {
      ...this.session,
      collectedCents: this.session.collectedCents + amount,
    };
    const parsedPaid = paidAt ? Date.parse(paidAt) : Number.NaN;
    const at = now();
    this.syncFight(at, amount, {
      id,
      grossCents: amount,
      paidAt: Number.isFinite(parsedPaid) ? parsedPaid : at,
      materialsCents: materialsCents ?? null,
    });
    this.pushEvent(
      makeEvent({
        kind: "sale",
        outputCents: amount,
        inputUnits: 0,
        label: saleTapeLabel(amount),
      }),
    );
    return true;
  }

  /** Print completed hours up to `at`. The one-second timer calls this. Safe to call again. */
  rollHours(at = now()): void {
    this.tickAt(at);
  }

  private tick() {
    this.tickAt(now());
  }

  private tickAt(t: number) {
    if (shopGate.blocksTicks()) return;
    if (this.session.clockedIn && this.session.hourSegmentStartedAt) {
      const elapsed = t - this.session.hourSegmentStartedAt;
      if (elapsed >= this.config.hourDurationMs) {
        const hours = Math.floor(elapsed / this.config.hourDurationMs);
        for (let i = 0; i < hours; i++) this.printHour(t);
        this.session.hourSegmentStartedAt += hours * this.config.hourDurationMs;
      }
    }

    for (const shift of [...this.shifts]) {
      if (shift.managedBy === "presence") continue;
      if (!shift.clockedIn || !shift.hourSegmentStartedAt) continue;
      const elapsed = paidThrough(shift, t) - shift.hourSegmentStartedAt;
      if (elapsed < this.config.hourDurationMs) continue;
      const hours = Math.floor(elapsed / this.config.hourDurationMs);
      let next = shift;
      for (let i = 0; i < hours; i++) next = this.printShiftHour(next, t);
      this.upsertShift({
        ...next,
        hourSegmentStartedAt: shift.hourSegmentStartedAt + hours * this.config.hourDurationMs,
      });
    }
  }

  private printShiftHour(shift: PersonShift, at: number): PersonShift {
    const amount = shift.hourlyCents;
    this.noteHours(shift.personId, shift.name, this.config.hourDurationMs, at);
    const next = { ...shift, outputCents: shift.outputCents + amount };
    this.pushEvent(
      makeEvent({
        kind: "hour_print",
        outputCents: amount,
        inputUnits: 0,
        label: signedLabel(-amount),
        createdAt: at,
      }),
    );
    return next;
  }

  private settleShift(shift: PersonShift, at: number): PersonShift {
    const end = paidThrough(shift, at);
    if (shift.hourSegmentStartedAt) {
      const elapsed = Math.max(0, end - shift.hourSegmentStartedAt);
      this.noteHours(shift.personId, shift.name, Math.min(elapsed, this.config.hourDurationMs), end);
    }
    const accrued = this.shiftAccrual(shift, at);
    if (accrued <= 0) return shift;
    const next = { ...shift, outputCents: shift.outputCents + accrued };
    this.pushEvent(
      makeEvent({
        kind: "hour_print",
        outputCents: accrued,
        inputUnits: 0,
        label: signedLabel(-accrued),
        createdAt: at,
      }),
    );
    return next;
  }

  private shiftAccrual(shift: PersonShift, t: number): number {
    if (!shift.clockedIn || !shift.hourSegmentStartedAt) return 0;
    const elapsed = Math.max(0, paidThrough(shift, t) - shift.hourSegmentStartedAt);
    const ratio = Math.min(1, elapsed / this.config.hourDurationMs);
    return Math.floor(shift.hourlyCents * ratio);
  }

  private upsertShift(next: PersonShift) {
    const index = this.shifts.findIndex((shift) => shift.personId === next.personId);
    if (index === -1) this.shifts = [...this.shifts, next];
    else this.shifts = this.shifts.map((shift, i) => (i === index ? next : shift));
  }

  private printHour(at: number) {
    const amount = this.config.hourlyOutputCents;
    this.session = {
      ...this.session,
      outputCents: this.session.outputCents + amount,
      hoursPrinted: this.session.hoursPrinted + 1,
    };
    const label = signedLabel(-amount);
    this.pushEvent(
      makeEvent({
        kind: "hour_print",
        outputCents: amount,
        inputUnits: 0,
        label,
        createdAt: at,
      }),
    );
  }

  private settlePartial(at: number) {
    const { accruedOutputCents } = this.derive(at);
    if (accruedOutputCents <= 0) return;
    this.session = {
      ...this.session,
      outputCents: this.session.outputCents + accruedOutputCents,
    };
    const label = signedLabel(-accruedOutputCents);
    this.pushEvent(
      makeEvent({
        kind: "hour_print",
        outputCents: accruedOutputCents,
        inputUnits: 0,
        label,
        createdAt: at,
      }),
    );
  }

  private syncFight(
    at: number,
    saleCents?: number,
    weekSale?: { id: string; grossCents: number; paidAt: number; materialsCents: number | null },
  ): FightView {
    return fightBook.sync({
      now: at,
      lifetimeCollected: this.session.collectedCents,
      lifetimeSettled: this.settledWages(),
      saleCents,
      weekSale,
      accrualSince: (since) => this.accrualSince(since, at),
      liveHoursSince: (since) => this.liveHoursSince(since, at),
    });
  }

  private settledWages(): number {
    return this.session.outputCents + this.shifts.reduce((sum, shift) => sum + shift.outputCents, 0);
  }

  /** Wages for the open hour, counting only time since `since`. Does not change what was printed. */
  private accrualSince(since: number, at: number): number {
    let total = 0;
    if (this.session.clockedIn && this.session.hourSegmentStartedAt) {
      total += this.partialWage(this.config.hourlyOutputCents, this.session.hourSegmentStartedAt, since, at);
    }
    for (const shift of this.shifts) {
      if (!shift.clockedIn || !shift.hourSegmentStartedAt) continue;
      total += this.partialWage(shift.hourlyCents, shift.hourSegmentStartedAt, since, paidThrough(shift, at));
    }
    return total;
  }

  private partialWage(hourly: number, segmentStart: number, since: number, at: number): number {
    const start = Math.max(segmentStart, since);
    const elapsed = Math.max(0, at - start);
    const ratio = Math.min(1, elapsed / this.config.hourDurationMs);
    return Math.floor(hourly * ratio);
  }

  private liveHoursSince(since: number, at: number): Array<{ personId: string; name: string; ms: number }> {
    const rows: Array<{ personId: string; name: string; ms: number }> = [];
    for (const shift of this.shifts) {
      if (!shift.clockedIn || !shift.hourSegmentStartedAt) continue;
      const start = Math.max(shift.hourSegmentStartedAt, since);
      const ms = Math.min(Math.max(0, paidThrough(shift, at) - start), this.config.hourDurationMs);
      if (ms > 0) rows.push({ personId: shift.personId, name: shift.name, ms });
    }
    return rows;
  }

  private noteHours(personId: string, name: string, ms: number, at: number) {
    fightBook.addHours(personId, name, ms, {
      now: at,
      lifetimeCollected: this.session.collectedCents,
      lifetimeSettled: this.settledWages(),
    });
  }

  private derive(t: number): {
    accruedOutputCents: number;
    msToNextPrint: number;
    inputMs: number;
  } {
    if (!this.session.clockedIn || !this.session.hourSegmentStartedAt) {
      return { accruedOutputCents: 0, msToNextPrint: 0, inputMs: 0 };
    }
    const inputMs = Math.max(0, t - (this.session.clockedInAt ?? t));
    const elapsed = Math.max(0, t - this.session.hourSegmentStartedAt);
    const ratio = Math.min(1, elapsed / this.config.hourDurationMs);
    const accruedOutputCents = Math.floor(
      this.config.hourlyOutputCents * ratio,
    );
    const msToNextPrint = Math.max(0, this.config.hourDurationMs - elapsed);
    return { accruedOutputCents, msToNextPrint, inputMs };
  }

  private pushEvent(event: PrintEvent) {
    this.events = [event, ...this.events].slice(0, 100);
    this.touch();
  }

  private remember(key: string) {
    if (this.seenExternal.has(key)) return;
    this.seenExternal.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > 4000) {
      const drop = this.seenOrder.splice(0, this.seenOrder.length - 4000);
      for (const id of drop) this.seenExternal.delete(id);
    }
  }

  private touch() {
    if (this.silent) return;
    this.onChange?.();
    this.notifyViewers();
  }
}

function paidThrough(shift: PersonShift, t: number): number {
  if (shift.holdAt == null) return t;
  return Math.min(t, shift.holdAt);
}

function signedLabel(cents: number): string {
  const body = formatDollars(Math.abs(cents));
  return cents < 0 ? `−$${body}` : `+$${body}`;
}

export function formatDollars(cents: number): string {
  const dollars = cents / 100;
  if (Number.isInteger(dollars)) return String(dollars);
  return dollars.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export const earnEngine = new EarnEngine();
