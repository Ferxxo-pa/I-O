import {
  fallbackFeed,
  feedError,
  ioFeedEndpoint,
  ioFeedSettings,
  parseIoFeed,
  type IoFeed,
  type IoFeedSettings,
} from "@shared/ioFeed";
import { earnEngine } from "../clock/engine";
import { log } from "../vite";
import { shopGate } from "./gate";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function pullIoFeed(
  settings: IoFeedSettings,
  date?: string,
  fetchImpl: FetchLike = fetch,
): Promise<IoFeed> {
  if (!settings.token) return fallbackFeed();
  const res = await fetchImpl(ioFeedEndpoint(settings.url, date), {
    headers: {
      Authorization: `Bearer ${settings.token}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(feedError(res.status));
  return parseIoFeed(await res.json());
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Poll ez-ledger. With no token the strip stays on the example book and nothing is fetched. */
export function startIoFeed() {
  if (timer) return;
  const settings = ioFeedSettings();
  if (!settings.token) {
    shopGate.useFallback(Date.now());
    earnEngine.noteLedgerPulse([]);
    log("ez-ledger io-feed token unset; strip is on the example book", "ledger");
    return;
  }
  shopGate.arm();
  const run = () => {
    void pullIoFeed(settings)
      .then((feed) => {
        const fresh = shopGate.apply(feed, Date.now(), true);
        earnEngine.noteLedgerPulse(fresh);
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : "io-feed request failed";
        log(message, "ledger");
      });
  };
  timer = setInterval(run, settings.pollMs);
  timer.unref?.();
  run();
}

export function stopIoFeed() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
