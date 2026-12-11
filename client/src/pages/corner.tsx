import { useEffect, useRef, useState } from "react";
import { shiftClockLabel, type BoomKind, type HudView } from "@shared/hud";

const BURST = [
  { x: -54, y: -30 },
  { x: -28, y: -48 },
  { x: 8, y: -52 },
  { x: 42, y: -36 },
  { x: 58, y: -8 },
  { x: 48, y: 24 },
  { x: 16, y: 42 },
  { x: -22, y: 40 },
  { x: -50, y: 16 },
  { x: -36, y: -8 },
  { x: 0, y: -18 },
  { x: 24, y: 8 },
];

function useElapsed(elapsedMs: number, ticking: boolean, calm: boolean) {
  const seen = useRef(Date.now());
  const snap = useRef(elapsedMs);
  const [now, setNow] = useState(() => Date.now());
  if (snap.current !== elapsedMs) {
    snap.current = elapsedMs;
    seen.current = Date.now();
  }
  useEffect(() => {
    if (!ticking || calm) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking, calm]);
  if (!ticking || calm) return elapsedMs;
  return elapsedMs + Math.max(0, now - seen.current);
}

function useBoom(hud: HudView, calm: boolean): BoomKind | null {
  const [fx, setFx] = useState<BoomKind | null>(calm ? hud.boom : null);
  const seen = useRef(calm ? hud.boomNonce : 0);
  useEffect(() => {
    if (calm) {
      setFx(hud.boom);
      return;
    }
    if (!hud.boom || hud.boomNonce === 0 || hud.boomNonce === seen.current) return;
    seen.current = hud.boomNonce;
    setFx(hud.boom);
    const id = window.setTimeout(() => setFx(null), 900);
    return () => window.clearTimeout(id);
  }, [calm, hud.boom, hud.boomNonce]);
  return fx;
}

function PersonGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="8" r="3.2" fill="currentColor" />
      <path fill="currentColor" d="M6.2 18.5c.8-3 2.9-4.5 5.8-4.5s5 1.5 5.8 4.5c.2.7-.3 1.3-1 1.3H7.2c-.7 0-1.2-.6-1-1.3Z" />
    </svg>
  );
}

function Flame() {
  return (
    <svg className="corner-flame" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
      />
    </svg>
  );
}

function Meter({
  name,
  fill,
  marker,
  value,
  tone,
  pulse,
  overflow,
}: {
  name: string;
  fill: number;
  marker?: number;
  value?: string;
  tone: "green" | "gold";
  pulse?: boolean;
  overflow?: boolean;
}) {
  return (
    <div
      className={`meter meter-${tone}${overflow ? " overflow" : ""}`}
      style={{ ["--fill" as string]: `${fill}%`, ["--marker" as string]: `${marker ?? 100}%` }}
    >
      <span className="meter-name">{name}</span>
      <span className="meter-track">
        <i className="meter-fill" />
        {marker != null && <i className="meter-marker" />}
        {pulse && marker != null && <i className="meter-pulse" />}
      </span>
      <span className="meter-value">{value ?? ""}</span>
    </div>
  );
}

export default function CornerStrip({
  hud,
  calm,
  collapsed,
  pending,
  shot,
  clockTitle,
  onToggle,
  onMore,
  onCollapse,
}: {
  hud: HudView;
  calm: boolean;
  collapsed: boolean;
  pending: boolean;
  shot: boolean;
  clockTitle: string;
  onToggle: () => void;
  onMore: () => void;
  onCollapse: () => void;
}) {
  const elapsed = useElapsed(hud.elapsedMs, hud.ticking, calm);
  const fx = useBoom(hud, calm);
  const desktop = typeof window !== "undefined" && Boolean(window.ioDesktop);
  const fxClass = fx ? ` fx fx-${fx}${calm ? " fx-hold" : ""}` : "";
  return (
    <article
      className={`corner corner-${hud.mode}${collapsed ? " is-collapsed" : ""}${calm ? " calm" : ""}${fxClass}`}
      data-hud={hud.mode}
      data-boom={fx ?? "none"}
      aria-label="I/O shop strip"
    >
      {hud.surpriseLabel && <div className="surprise-badge">{hud.surpriseLabel}</div>}
      {fx && (
        <span className="burst" aria-hidden>
          {BURST.map((dot, index) => (
            <i key={index} className="particle" style={{ ["--x" as string]: `${dot.x}px`, ["--y" as string]: `${dot.y}px` }} />
          ))}
        </span>
      )}
      <header className="corner-head">
        <button type="button" className="corner-mark" onClick={onToggle} disabled={pending} title={clockTitle}>
          I/O
        </button>
        {!shot && (
          <span className="corner-tools">
            {desktop && (
              <button type="button" onClick={() => window.ioDesktop?.hide()} aria-label="Hide strip">
                Hide
              </button>
            )}
            {!collapsed && (
              <button type="button" onClick={onMore} aria-label="More">
                +
              </button>
            )}
            <button type="button" onClick={onCollapse} aria-label={collapsed ? "Expand" : "Collapse"}>
              {collapsed ? "›" : "‹"}
            </button>
          </span>
        )}
        <strong className="corner-headline">{hud.headline}</strong>
      </header>
      {!collapsed && (
        <>
          <div className="split" aria-hidden>
            <span className="split-track">
              <i className="in" style={{ width: `${hud.inPct}%` }} />
              <i className="out" style={{ width: `${hud.outPct}%` }} />
            </span>
            <span className="split-nums">
              <span className="up">{hud.moneyInLabel}</span>
              <span className="down">{hud.moneyOutLabel}</span>
            </span>
          </div>
          <Meter
            name="Daily"
            tone="green"
            fill={hud.dailyFillPct}
            marker={hud.dailyMarkerPct}
            value={hud.dailyTargetLabel}
            pulse={hud.mode === "surprise"}
            overflow={hud.mode === "win"}
          />
          <Meter name="Weekly" tone="green" fill={hud.weeklyFillPct} />
          <Meter name="Level" tone="gold" fill={hud.levelPct} value={hud.levelLabel} />
          {hud.targetMovedLabel && <p className="target-moved">{hud.targetMovedLabel}</p>}
          <footer className="corner-foot">
            <span className="crew" aria-label="Clocked in">
              {hud.crew.map((person) => (
                <span key={person.id} className={`avatar${person.in ? " in" : ""}`} title={person.name}>
                  <PersonGlyph />
                  <i className="dot" />
                  <span className="sr">{person.name}</span>
                </span>
              ))}
              {hud.onShiftLabel && <em>{hud.onShiftLabel}</em>}
            </span>
            {hud.mode === "paused" ? (
              <span className="paused-row">
                <span className="paused-badge">
                  <i className="pause-icon" aria-hidden />
                  {hud.pausedLabel}
                </span>
                {hud.queuedLabel && <span className="queued-pill">{hud.queuedLabel}</span>}
              </span>
            ) : (
              <span className="shift">
                <strong>{shiftClockLabel(elapsed)}</strong>
                <em>{hud.timerCaption}</em>
              </span>
            )}
            {hud.mode === "win" ? (
              <span className="win-row">
                <span className="streak-pill">
                  <Flame />
                  +1 streak
                </span>
                <span className="level-up">Level up</span>
              </span>
            ) : (
              hud.mode !== "paused" && (
                <span className={`streak${hud.streak === 0 ? " cold" : ""}`} title="Day streak">
                  <Flame />
                  <strong>{hud.streak}</strong>
                </span>
              )
            )}
          </footer>
        </>
      )}
    </article>
  );
}
