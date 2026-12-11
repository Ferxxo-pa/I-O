import { z } from "zod";
import { formatCents, formatShift } from "./ioFeed";

/** A sale at least this size punches the strip. $500. */
export const BIG_SALE_CENTS = 50_000;

export const hudModeSchema = z.enum(["live", "surprise", "paused", "win"]);
export type HudMode = z.infer<typeof hudModeSchema>;

export const boomSchema = z.enum(["sale", "surprise", "level"]);
export type BoomKind = z.infer<typeof boomSchema>;

export const hudCrewSchema = z.object({
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  in: z.boolean(),
});

export const hudViewSchema = z.object({
  mode: hudModeSchema,
  source: z.enum(["feed", "example", "empty"]),
  collectedCents: z.number().int(),
  moneyOutCents: z.number().int(),
  baselineTargetCents: z.number().int(),
  effectiveTargetCents: z.number().int(),
  remainingCents: z.number().int(),
  overCents: z.number().int(),
  surpriseCents: z.number().int(),
  weeklyCollectedCents: z.number().int(),
  weeklyTargetCents: z.number().int(),
  inPct: z.number(),
  outPct: z.number(),
  dailyFillPct: z.number(),
  dailyMarkerPct: z.number(),
  weeklyFillPct: z.number(),
  level: z.number().int(),
  levelPct: z.number(),
  streak: z.number().int(),
  crew: z.array(hudCrewSchema),
  clockedInCount: z.number().int(),
  elapsedMs: z.number().int(),
  asOf: z.number(),
  ticking: z.boolean(),
  queuedCount: z.number().int(),
  queuedCents: z.number().int(),
  headline: z.string(),
  moneyInLabel: z.string(),
  moneyOutLabel: z.string(),
  dailyTargetLabel: z.string(),
  surpriseLabel: z.string().nullable(),
  targetMovedLabel: z.string().nullable(),
  pausedLabel: z.string().nullable(),
  queuedLabel: z.string().nullable(),
  onShiftLabel: z.string().nullable(),
  timerCaption: z.string(),
  levelLabel: z.string(),
  levelUp: z.boolean(),
  streakBump: z.boolean(),
  boom: boomSchema.nullable(),
  boomNonce: z.number().int(),
});

export type HudView = z.infer<typeof hudViewSchema>;
export type HudCrew = z.infer<typeof hudCrewSchema>;

export type HudNumbers = {
  source: HudView["source"];
  running: boolean;
  collectedCents: number;
  moneyOutCents: number;
  baselineTargetCents: number;
  effectiveTargetCents: number;
  surpriseCents: number;
  weeklyCollectedCents: number;
  weeklyTargetCents: number;
  crew: HudCrew[];
  clockedInCount: number;
  elapsedMs: number;
  asOf: number;
  queuedCount: number;
  queuedCents: number;
  level: number;
  levelPct: number;
  streak: number;
  boom: BoomKind | null;
  boomNonce: number;
};

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function emptyHud(at = 0): HudView {
  return presentHud({
    source: "empty",
    running: false,
    collectedCents: 0,
    moneyOutCents: 0,
    baselineTargetCents: 0,
    effectiveTargetCents: 0,
    surpriseCents: 0,
    weeklyCollectedCents: 0,
    weeklyTargetCents: 0,
    crew: [],
    clockedInCount: 0,
    elapsedMs: 0,
    asOf: at,
    queuedCount: 0,
    queuedCents: 0,
    level: 1,
    levelPct: 0,
    streak: 0,
    boom: null,
    boomNonce: 0,
  });
}

export function presentHud(model: HudNumbers): HudView {
  const collected = Math.max(0, model.collectedCents);
  const moneyOut = Math.max(0, model.moneyOutCents);
  const baseline = Math.max(0, model.baselineTargetCents);
  const effective = Math.max(0, model.effectiveTargetCents);
  const remaining = Math.max(0, effective - collected);
  const over = Math.max(0, collected - effective);
  const won = model.running && effective > 0 && collected >= effective;
  const surprise = model.running && !won && model.surpriseCents > 0;
  const mode: HudMode = !model.running ? "paused" : won ? "win" : surprise ? "surprise" : "live";
  const split = collected + moneyOut;
  const inPct = split === 0 ? 0 : (collected / split) * 100;
  const bars = dailyBars(collected, baseline, effective, won);
  const weeklyFill =
    model.weeklyTargetCents > 0
      ? Math.min(100, (Math.max(0, model.weeklyCollectedCents) / model.weeklyTargetCents) * 100)
      : 0;
  const count = model.clockedInCount;
  return {
    mode,
    source: model.source,
    collectedCents: collected,
    moneyOutCents: moneyOut,
    baselineTargetCents: baseline,
    effectiveTargetCents: effective,
    remainingCents: remaining,
    overCents: over,
    surpriseCents: Math.max(0, model.surpriseCents),
    weeklyCollectedCents: Math.max(0, model.weeklyCollectedCents),
    weeklyTargetCents: Math.max(0, model.weeklyTargetCents),
    inPct,
    outPct: split === 0 ? 0 : 100 - inPct,
    dailyFillPct: bars.fill,
    dailyMarkerPct: bars.marker,
    weeklyFillPct: weeklyFill,
    level: model.level,
    levelPct: clamp(model.levelPct),
    streak: Math.max(0, model.streak),
    crew: model.crew,
    clockedInCount: count,
    elapsedMs: Math.max(0, Math.round(model.elapsedMs)),
    asOf: model.asOf,
    ticking: mode !== "paused",
    queuedCount: model.queuedCount,
    queuedCents: model.queuedCents,
    headline: over > 0 && won ? `+$${formatCents(over, "trim")} over` : `$${formatCents(remaining, "trim")} to go`,
    moneyInLabel: `+$${formatCents(collected)}`,
    moneyOutLabel: `-$${formatCents(moneyOut)}`,
    dailyTargetLabel: `$${formatCents(effective, "trim")}`,
    surpriseLabel: surprise ? `+$${formatCents(model.surpriseCents, "trim")} SURPRISE HIT` : null,
    targetMovedLabel: surprise ? `target moved +$${formatCents(model.surpriseCents, "trim")}` : null,
    pausedLabel: mode === "paused" ? "PAUSED · 0 CLOCKED IN" : null,
    queuedLabel: mode === "paused" && model.queuedCount > 0 ? "OFF-HOURS QUEUED" : null,
    onShiftLabel: count > 0 ? `${count} on shift` : null,
    timerCaption: mode === "paused" ? "SHIFT TIME · PAUSED" : "SHIFT TIME · TICKING",
    levelLabel: `Lv ${model.level}`,
    levelUp: mode === "win",
    streakBump: mode === "win",
    boom: model.boom,
    boomNonce: model.boomNonce,
  };
}

function dailyBars(
  collected: number,
  baseline: number,
  effective: number,
  won: boolean,
): { fill: number; marker: number } {
  if (won) {
    const scale = Math.max(collected, effective, 1);
    return { fill: 100, marker: Math.min(100, (effective / scale) * 100) };
  }
  const span = Math.max(baseline * 1.15, effective, 1);
  return {
    fill: Math.min(100, (collected / span) * 100),
    marker: Math.min(100, (effective / span) * 100),
  };
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

const PREVIEW_CREW: HudCrew[] = [
  { id: "ez", name: "Ezven", initials: "E", in: true },
  { id: "ar", name: "Alex Rivera", initials: "AR", in: true },
  { id: "jl", name: "Jordan Lee", initials: "JL", in: true },
];

const SHIFT_PREVIEW_MS = (5 * 3600 + 12 * 60 + 40) * 1000;

/** Approved art for the four strip states. Labels match the shop schematics. */
export function previewHud(mode: HudMode, boom: BoomKind | null = null): HudView {
  const paused = mode === "paused";
  const crew = PREVIEW_CREW.map((person) => ({ ...person, in: !paused }));
  const base: HudView = {
    mode,
    source: "example",
    collectedCents: mode === "win" ? 224_000 : 120_100,
    moneyOutCents: mode === "surprise" ? 92_900 : mode === "win" ? 28_500 : 58_900,
    baselineTargetCents: 181_300,
    effectiveTargetCents: mode === "surprise" ? 215_300 : 181_300,
    remainingCents: mode === "surprise" ? 95_200 : mode === "win" ? 0 : 61_200,
    overCents: mode === "win" ? 14_200 : 0,
    surpriseCents: mode === "surprise" ? 34_000 : 0,
    weeklyCollectedCents: 480_400,
    weeklyTargetCents: 906_500,
    inPct: mode === "win" ? 88.7 : mode === "surprise" ? 56.4 : 67.1,
    outPct: mode === "win" ? 11.3 : mode === "surprise" ? 43.6 : 32.9,
    dailyFillPct: mode === "win" ? 100 : mode === "surprise" ? 64 : 78,
    dailyMarkerPct: mode === "win" ? 72 : mode === "surprise" ? 96 : 92,
    weeklyFillPct: mode === "win" ? 84 : 62,
    level: 2,
    levelPct: mode === "win" ? 100 : 46,
    streak: 4,
    crew,
    clockedInCount: paused ? 0 : 3,
    elapsedMs: SHIFT_PREVIEW_MS,
    asOf: 0,
    ticking: !paused,
    queuedCount: paused ? 1 : 0,
    queuedCents: paused ? 34_000 : 0,
    headline: mode === "win" ? "+$142 over" : mode === "surprise" ? "$952 to go" : "$612 to go",
    moneyInLabel: mode === "win" ? "+$2,240.00" : "+$1,201.00",
    moneyOutLabel: mode === "surprise" ? "-$929.00" : mode === "win" ? "-$285.00" : "-$589.00",
    dailyTargetLabel: mode === "surprise" ? "$2,153" : "$1,813",
    surpriseLabel: mode === "surprise" ? "+$340 SURPRISE HIT" : null,
    targetMovedLabel: mode === "surprise" ? "target moved +$340" : null,
    pausedLabel: paused ? "PAUSED · 0 CLOCKED IN" : null,
    queuedLabel: paused ? "OFF-HOURS QUEUED" : null,
    onShiftLabel: paused ? null : "3 on shift",
    timerCaption: paused ? "SHIFT TIME · PAUSED" : "SHIFT TIME · TICKING",
    levelLabel: "Lv 2",
    levelUp: mode === "win",
    streakBump: mode === "win",
    boom,
    boomNonce: boom ? 1 : 0,
  };
  return base;
}

export function shiftClockLabel(ms: number): string {
  return formatShift(ms);
}
