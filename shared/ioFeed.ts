import { z } from "zod";
import { SHOP_ZONE, zonedParts } from "./fight";

/** Read-only ez-ledger book. Money is integer cents. */
export const DEFAULT_IO_FEED_URL =
  "https://qgtbrxzyacendernccnm.supabase.co/functions/v1/io-feed";

const money = z.number().int();

export const ioPeriodSchema = z.object({
  from: z.string(),
  to: z.string(),
  open_days: z.number().int().nonnegative(),
  sales_count: z.number().int().nonnegative(),
  collected_cents: money,
  sales_tax_cents: money,
  refunds_cents: money,
  net_collected_cents: money,
  square_fees_cents: money,
  expenses_cents: money,
  surprise_expenses_cents: money,
  baseline_target_cents: money,
  effective_target_cents: money,
  remaining_to_target_cents: money,
});

export const ioWeekSchema = ioPeriodSchema.extend({
  start: z.string(),
  end: z.string(),
});

export const ioSettingsSchema = z.object({
  version: z.number().int(),
  fixed_monthly_cents: money,
  car_loan_bmo_monthly_cents: money,
  google_fiber_monthly_cents: money,
  include_optional_costs: z.boolean(),
  open_days_per_month: z.number().int().positive(),
  open_weekdays: z.array(z.number().int().min(0).max(6)),
  materials_bps: z.number().int(),
  square_fee_bps: z.number().int(),
  baseline_daily_target_cents: money,
  daily_target_without_optional_cents: money,
  daily_target_with_optional_cents: money,
  note: z.string(),
});

export const ioSaleSchema = z.object({
  id: z.string().min(1),
  amount_cents: money,
  tax_cents: money,
  fee_cents: money,
  occurred_at: z.string(),
  day: z.string(),
  source: z.string(),
  tender: z.string(),
  status: z.string(),
  refunded: z.boolean(),
  refunded_cents: money,
  note: z.string(),
});

export const ioExpenseSchema = z.object({
  id: z.string().min(1),
  amount_cents: money,
  occurred_at: z.string(),
  day: z.string(),
  source: z.string(),
  category: z.string(),
  is_surprise: z.boolean(),
  paid_via: z.string(),
  status: z.string(),
  note: z.string(),
});

export const ioRefundSchema = z.object({
  id: z.string().min(1),
  payment_id: z.string(),
  amount_cents: money,
  occurred_at: z.string(),
  day: z.string(),
});

export const ioFeedSchema = z.object({
  as_of: z.string(),
  timezone: z.string(),
  date: z.string(),
  is_open_day: z.boolean(),
  today: ioPeriodSchema,
  week: ioWeekSchema,
  settings: ioSettingsSchema,
  sales: z.array(ioSaleSchema).default([]),
  refunds: z.array(ioRefundSchema).default([]),
  expenses: z.array(ioExpenseSchema).default([]),
  surprise_expenses: z.array(ioExpenseSchema).default([]),
  freshness: z.object({
    last_square_event_at: z.string().nullable(),
    last_manual_entry_at: z.string().nullable(),
  }),
});

export type IoFeed = z.infer<typeof ioFeedSchema>;
export type IoSale = z.infer<typeof ioSaleSchema>;
export type IoExpense = z.infer<typeof ioExpenseSchema>;

export type IoFeedSettings = {
  url: string;
  token: string;
  pollMs: number;
};

const MIN_POLL_MS = 5_000;
const DEFAULT_POLL_MS = 15_000;

export function ioFeedSettings(env: NodeJS.ProcessEnv = process.env): IoFeedSettings {
  const raw = Number(env.EZ_LEDGER_IO_FEED_POLL_MS);
  const pollMs = Number.isFinite(raw) && raw >= MIN_POLL_MS ? Math.round(raw) : DEFAULT_POLL_MS;
  return {
    url: env.EZ_LEDGER_IO_FEED_URL?.trim() || DEFAULT_IO_FEED_URL,
    token: env.EZ_LEDGER_IO_FEED_TOKEN?.trim() || "",
    pollMs,
  };
}

/** Optional `?date=YYYY-MM-DD`. The feed defaults to today in America/Chicago. */
export function ioFeedEndpoint(base: string, date?: string): string {
  if (!date) return base;
  const url = new URL(base);
  url.searchParams.set("date", date);
  return url.toString();
}

export function feedError(status: number): string {
  return `io-feed request failed (${status})`;
}

export function dedupeById<T extends { id: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

/** One row per sale id. Square invoices, POS, online, and cash/crypto share that id. */
export function dedupeSales(sales: readonly IoSale[]): IoSale[] {
  return dedupeById(sales);
}

export function parseIoFeed(body: unknown): IoFeed {
  const parsed = ioFeedSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("io-feed response did not match the book");
  }
  const feed = parsed.data;
  return {
    ...feed,
    sales: dedupeSales(feed.sales),
    refunds: dedupeById(feed.refunds),
    expenses: dedupeById(feed.expenses),
    surprise_expenses: dedupeById(
      feed.surprise_expenses.length > 0
        ? feed.surprise_expenses
        : feed.expenses.filter((row) => row.is_surprise),
    ),
  };
}

/** Targets Finance published. Callers display these; they do not recompute the formula. */
export function readTargets(feed: IoFeed): {
  baselineCents: number;
  effectiveCents: number;
  surpriseCents: number;
} {
  return {
    baselineCents: feed.today.baseline_target_cents,
    effectiveCents: feed.today.effective_target_cents,
    surpriseCents: feed.today.surprise_expenses_cents,
  };
}

export function formatCents(cents: number, digits: "always" | "trim" = "always"): string {
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const frac = abs % 100;
  const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (digits === "trim" && frac === 0) return grouped;
  return `${grouped}.${String(frac).padStart(2, "0")}`;
}

export function formatShift(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/** Example book so the strip and the tests run with no token. */
export function fallbackFeed(at = Date.now()): IoFeed {
  const date = zonedParts(at, SHOP_ZONE).key;
  const monday = shiftToMonday(date);
  return {
    as_of: new Date(at).toISOString(),
    timezone: SHOP_ZONE,
    date,
    is_open_day: true,
    today: {
      from: date,
      to: date,
      open_days: 1,
      sales_count: 4,
      collected_cents: 120_100,
      sales_tax_cents: 0,
      refunds_cents: 0,
      net_collected_cents: 120_100,
      square_fees_cents: 0,
      expenses_cents: 58_900,
      surprise_expenses_cents: 0,
      baseline_target_cents: 181_300,
      effective_target_cents: 181_300,
      remaining_to_target_cents: 61_200,
    },
    week: {
      from: monday,
      to: date,
      start: monday,
      end: addDays(monday, 6),
      open_days: 5,
      sales_count: 11,
      collected_cents: 480_400,
      sales_tax_cents: 0,
      refunds_cents: 0,
      net_collected_cents: 480_400,
      square_fees_cents: 0,
      expenses_cents: 58_900,
      surprise_expenses_cents: 0,
      baseline_target_cents: 906_500,
      effective_target_cents: 906_500,
      remaining_to_target_cents: 426_100,
    },
    settings: {
      version: 1,
      fixed_monthly_cents: 290_000,
      car_loan_bmo_monthly_cents: 0,
      google_fiber_monthly_cents: 0,
      include_optional_costs: false,
      open_days_per_month: 22,
      open_weekdays: [1, 2, 3, 4, 5],
      materials_bps: 1_300,
      square_fee_bps: 300,
      baseline_daily_target_cents: 181_300,
      daily_target_without_optional_cents: 181_300,
      daily_target_with_optional_cents: 191_900,
      note: "Example book used when EZ_LEDGER_IO_FEED_TOKEN is unset.",
    },
    sales: [
      sale(date, "example-invoice", 70_000, "square_invoice"),
      sale(date, "example-pos", 30_100, "square_pos"),
      sale(date, "example-online", 12_000, "online"),
      sale(date, "example-cash", 8_000, "cash"),
    ],
    refunds: [],
    expenses: [expense(date, "example-expense", 58_900, false)],
    surprise_expenses: [],
    freshness: { last_square_event_at: null, last_manual_entry_at: null },
  };
}

function sale(day: string, id: string, amount: number, source: string): IoSale {
  return {
    id,
    amount_cents: amount,
    tax_cents: 0,
    fee_cents: 0,
    occurred_at: `${day}T15:00:00.000Z`,
    day,
    source,
    tender: source === "cash" ? "cash" : "card",
    status: "COMPLETED",
    refunded: false,
    refunded_cents: 0,
    note: "",
  };
}

function expense(day: string, id: string, amount: number, surprise: boolean): IoExpense {
  return {
    id,
    amount_cents: amount,
    occurred_at: `${day}T16:00:00.000Z`,
    day,
    source: "manual",
    category: surprise ? "surprise" : "operating",
    is_surprise: surprise,
    paid_via: "card",
    status: "PAID",
    note: "",
  };
}

function shiftToMonday(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const delta = weekday === 0 ? -6 : 1 - weekday;
  return addDays(key, delta);
}

function addDays(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
