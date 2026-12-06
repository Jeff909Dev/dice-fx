import { useEffect, useRef } from "react";
import { PRODUCT_NAME } from "../domain/product";
import { useEngine } from "../state/use-engine";
import { SIDE_TONES } from "../theme/tones";
import { METER_HOT_DB, meterFraction, meterStep, SILENT_METER, type MeterShown } from "../transport/meter";

/** The warnings' red: the top of the meter, from METER_HOT_DB. */
const DANGER = "#f87171";
/** Where the danger red starts, as a share of the bar from its bottom. */
const HOT = meterFraction(METER_HOT_DB);
const EMPTY = "inset(100% 0 0 0)";
/** The meter's own: the bars sit 2 px inside its sunken box. */
const INSET = "absolute inset-[2px]";

/** A bar of `tone` to the hot mark and red above it, fixed: the clip shows its bottom part. */
const barImage = (tone: string) => `linear-gradient(to top, ${tone} ${HOT * 100}%, ${DANGER} ${HOT * 100}%)`;
/** The share of a bar `rows` device pixels tall above `fraction` of it, in %, on a whole pixel. */
const above = (fraction: number, rows: number) => (Math.round((1 - fraction) * rows) / rows) * 100;

const HELP = {
  input: "IN: how loud the track comes in. The line holds the last peak; red is the top 3 dB",
  output: `OUT: how loud ${PRODUCT_NAME} plays it, after MIX and OUTPUT. The line holds the last peak; red is the top 3 dB`,
} as const;

/**
 * The level meter, for input or output: the peak in the side's tone and the RMS
 * body lighter over it, red from −3 dBFS, and a line that holds the last peak. Each SpectrumFrame
 * writes its styles straight through refs, 30 times a second, and never re-renders.
 */
export function Meter({ side }: { side: "input" | "output" }) {
  const { levels } = useEngine();
  const peakRef = useRef<HTMLDivElement>(null);
  const rmsRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const [peakBar, rmsBar, holdLine] = [peakRef.current, rmsRef.current, holdRef.current];
    if (!peakBar || !rmsBar || !holdLine) return;
    let shown: MeterShown = SILENT_METER;
    const painted = { peak: EMPTY, rms: EMPTY, hold: "", visible: false, hot: false };
    const height = peakBar.clientHeight;
    return levels.subscribe((frame, now) => {
      shown = meterStep(shown, frame[side], now);
      const rows = Math.max(1, height * window.devicePixelRatio);
      const held = above(meterFraction(shown.hold), rows);
      const next = {
        peak: `inset(${above(meterFraction(shown.peak), rows)}% 0 0 0)`,
        rms: `inset(${above(meterFraction(shown.rms), rows)}% 0 0 0)`,
        hold: `translateY(${held}%)`,
        visible: held < 100,
        hot: shown.hold >= METER_HOT_DB,
      };
      if (next.peak !== painted.peak) peakBar.style.clipPath = next.peak;
      if (next.rms !== painted.rms) rmsBar.style.clipPath = next.rms;
      if (next.hold !== painted.hold) holdLine.style.transform = next.hold;
      if (next.visible !== painted.visible) holdLine.style.visibility = next.visible ? "visible" : "hidden";
      if (next.hot !== painted.hot) holdLine.style.borderTopColor = next.hot ? DANGER : "var(--foreground)";
      Object.assign(painted, next);
    });
  }, [levels, side]);

  const tones = SIDE_TONES[side];
  return (
    <div className="flex items-center gap-1.5" title={HELP[side]}>
      <span className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--muted)]">{side === "input" ? "IN" : "OUT"}</span>
      <div
        data-meter={side}
        aria-hidden="true"
        className="relative h-8 w-3 shrink-0 overflow-hidden rounded-[var(--stp-radius-sm)]"
        style={{ background: "var(--display)", boxShadow: "var(--stp-relief-down)" }}
      >
        <div ref={peakRef} data-meter-peak="" className={INSET} style={{ backgroundImage: barImage(tones.peak), clipPath: EMPTY }} />
        <div ref={rmsRef} data-meter-rms="" className={INSET} style={{ backgroundImage: barImage(tones.rms), clipPath: EMPTY }} />
        {/* The peak line: this box's top border, moved down by the share of the bar above the peak it holds. */}
        <div
          ref={holdRef}
          data-meter-hold=""
          className={`${INSET} border-t border-solid`}
          style={{ borderTopColor: "var(--foreground)", transform: "translateY(100%)", visibility: "hidden" }}
        />
      </div>
    </div>
  );
}
