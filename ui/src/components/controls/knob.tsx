import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { dragPhase } from "../../domain/drag-phase";
import { arcFor, describeArc, polarToCartesian, quantize, TRACK } from "./knob-geometry";

/**
 * Stepista 2.0.2 knob (Dirección 3, MOCKUP_TPL `.dial`/`.ring`/`.disc`):
 * a 2 px ring on `--stp-knob-track`, a flat disc with contained relief and a
 * pointer dot. Ported without Stepista's help system; adds bipolar arcs,
 * float steps and three layouts.
 */
type KnobProps = {
  value: number;
  onChange: (value: number) => void;
  /** End of a drag or a discrete change: the caller flushes what it coalesced. */
  onGestureEnd?: () => void;
  min: number;
  max: number;
  /** Quantization; continuous knobs default to 1/1000 of the range. */
  step?: number;
  /** Where `steps` arrows or wheel notches take the value, when a step is not a share of the
   * range, such as the volume's 0.5 dB. Shift with an arrow, PageUp and PageDown are 10 steps. */
  nudge?: (value: number, steps: number) => number;
  /** Double click returns here. */
  defaultValue?: number;
  /** Arc grows from the top (zero) instead of from the minimum. */
  bipolar?: boolean;
  /** Dial diameter in px, a multiple of 4. */
  size?: number;
  label: string;
  /** The name a screen reader and the tooltip give, when the label alone is ambiguous ("MIX" of PITCH): the label by default. */
  ariaLabel?: string;
  /** Value text inside the dial, where a unit has no room. */
  format: (value: number) => string;
  /** The value with its unit, "53 %": beside an inline knob, in the tooltip and as aria-valuetext; defaults to format. */
  valueText?: (value: number) => string;
  /** stack: label under the dial. inline: label and value to the right. bare: the dial alone. */
  layout?: "stack" | "inline" | "bare";
  /** Off in scrolling lists, where the wheel must scroll. */
  wheel?: boolean;
  /** Why the knob does not sound now, such as "SC is off": it dims, says so in its tooltip and keeps turning. */
  inactive?: string;
  /** What else the tooltip says, after the value. */
  hint?: string;
  /** The host parameter it sets, as data-param: the controls check finds every parameter by it. */
  param?: string;
};

/** Scale the dial from its 46 px reference geometry to fit the 4 px grid. */
const DIAL_BASE = 46;
const DEFAULT_SIZE = 48;
/** A wheel gesture ends this long after its last tick: one step of the history, however many ticks. */
const WHEEL_GESTURE_MS = 300;
/** How long a bare dial keeps showing its value after a drag, a key or the wheel changed it. */
const SHOW_VALUE_MS = 1000;
/** The steps a key moves the value; Shift makes an arrow ten. Home and End go to the ends. */
const KEY_STEPS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };

export function Knob({
  value,
  onChange,
  onGestureEnd,
  min,
  max,
  step,
  nudge,
  defaultValue,
  bipolar = false,
  size = DEFAULT_SIZE,
  label,
  ariaLabel,
  format,
  valueText,
  layout = "stack",
  wheel = true,
  inactive,
  hint,
  param,
}: KnobProps) {
  const dialRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; startValue: number } | null>(null);
  // A bare dial has no room for its value at rest: it shows it while dragged, and a moment after any change.
  const [valueShown, setValueShown] = useState(false);
  const hideValue = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showValue = (linger: boolean) => {
    if (hideValue.current) clearTimeout(hideValue.current);
    hideValue.current = linger ? setTimeout(() => setValueShown(false), SHOW_VALUE_MS) : null;
    setValueShown(true);
  };

  const range = max - min;
  const quantum = step ?? range / 1000;
  const keyStep = step ?? range / 100;
  const snap = useCallback((v: number) => quantize(v, min, max, quantum), [min, max, quantum]);
  /** `steps` arrows or wheel notches from `v`. */
  const stepped = (v: number, steps: number) => (nudge ? Math.min(max, Math.max(min, nudge(v, steps))) : snap(v + steps * keyStep));

  // Latest props for the native wheel listener, which is registered once.
  const latest = useRef({ value, onChange, onGestureEnd, stepped, showValue });
  useEffect(() => {
    latest.current = { value, onChange, onGestureEnd, stepped, showValue };
  });

  useEffect(() => {
    const el = dialRef.current;
    if (!el || !wheel) return;
    let gestureEnd: ReturnType<typeof setTimeout> | null = null;
    const endGesture = () => {
      gestureEnd = null;
      latest.current.onGestureEnd?.();
    };
    // Native listener: React's onWheel is passive and cannot preventDefault.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { value: v, onChange: change, stepped: step, showValue: show } = latest.current;
      change(step(v, e.deltaY < 0 ? 1 : -1));
      show(true);
      if (gestureEnd) clearTimeout(gestureEnd);
      gestureEnd = setTimeout(endGesture, WHEEL_GESTURE_MS);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      // Unmounted mid-gesture: its last tick still goes out.
      if (gestureEnd) {
        clearTimeout(gestureEnd);
        endGesture();
      }
    };
  }, [wheel]);

  useEffect(
    () => () => {
      if (hideValue.current) clearTimeout(hideValue.current);
    },
    [],
  );

  // Stepista U4-4: Pointer Events + setPointerCapture, never window mousemove/mouseup,
  // so a lost mouseup (the host steals focus) cannot leave the knob glued to the cursor.
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!drag.current) return;
    drag.current = null;
    showValue(true);
    onGestureEnd?.();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startValue: value };
    showValue(false);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const phase = dragPhase("move", e.button, drag.current !== null);
    if (phase === "end") return endDrag(e);
    if (phase === "down") return onPointerDown(e);
    if (!drag.current) return;
    const pixelsForFullRange = e.shiftKey ? 600 : 150;
    const delta = ((drag.current.startY - e.clientY) / pixelsForFullRange) * range;
    const next = snap(drag.current.startValue + delta);
    if (next !== value) onChange(next);
  };

  const onDoubleClick = () => {
    if (defaultValue === undefined) return;
    onChange(snap(defaultValue));
    showValue(true);
    onGestureEnd?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const steps = KEY_STEPS[e.key];
    let next: number;
    if (e.key === "Home") next = min;
    else if (e.key === "End") next = max;
    else if (steps !== undefined) next = stepped(value, e.shiftKey && Math.abs(steps) === 1 ? steps * 10 : steps);
    else return;
    e.preventDefault();
    onChange(next);
    showValue(true);
    onGestureEnd?.();
  };

  const d = size;
  const center = d / 2;
  const ringStroke = 2;
  const ringRadius = center - ringStroke / 2;
  const discInset = Math.round((5 / DIAL_BASE) * d);
  const pointerRadius = center - discInset - 3.5 * (d / DIAL_BASE);
  const pointerDiameter = d >= 40 ? 3 : 2.5;

  const { fromDeg, pointerDeg } = arcFor(value, min, max, bipolar);
  const trackPath = describeArc(center, center, ringRadius, TRACK.fromDeg, TRACK.toDeg);
  const valuePath = describeArc(center, center, ringRadius, Math.min(fromDeg, pointerDeg), Math.max(fromDeg, pointerDeg));
  const pointer = polarToCartesian(center, center, pointerRadius, pointerDeg);
  const text = format(value);
  // The value with its unit: the inline value, the tooltip and aria-valuetext.
  const fullText = valueText ? valueText(value) : text;
  const showInside = layout !== "inline" && (d >= 40 || (layout === "bare" && valueShown));
  // At 40 px the disc is 32 px and five characters of 11 px mono ("HP1k2", "−12.0") are 33: a tighter
  // tracking keeps them inside at the same size.
  const insideFont = d >= 46 ? "text-[12px]" : d >= 40 ? "text-[11px] tracking-[-0.05em]" : "text-[10px]";
  // Inactive, the marks that read as the value step down to the disabled grey; the knob still turns.
  const ink = inactive ? "var(--dfx-disabled)" : "var(--foreground)";

  const dial = (
    <div
      ref={dialRef}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel ?? label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={fullText}
      title={`${ariaLabel ?? label}: ${fullText}${hint ? `. ${hint}` : ""}${inactive ? `. ${inactive}` : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      data-knob={label.toLowerCase()}
      data-param={param}
      className="relative shrink-0 cursor-grab rounded-full outline-none active:cursor-grabbing hover:[--stp-knob-track:var(--stp-knob-track-hover)] focus-visible:ring-2 focus-visible:ring-[#F59E0B]/60 focus-visible:[--stp-knob-track:var(--stp-knob-track-hover)]"
      style={{ width: d, height: d, touchAction: "none", ["--stp-knob-track" as string]: "var(--border)" }}
    >
      <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden="true" className="absolute inset-0">
        <path d={trackPath} fill="none" stroke="var(--stp-knob-track)" strokeWidth={ringStroke} strokeLinecap="butt" />
        {valuePath && <path d={valuePath} fill="none" stroke={ink} strokeWidth={ringStroke} strokeLinecap="butt" />}
      </svg>
      <div
        className="absolute rounded-full"
        style={{
          inset: discInset,
          background: "radial-gradient(circle at 50% 30%, #2a2a2f, #1c1c20 60%, #161619)",
          boxShadow: "var(--stp-relief-up), 0 2px 2px rgba(0,0,0,.9)",
        }}
      />
      <div
        className="absolute rounded-full"
        style={{ width: pointerDiameter, height: pointerDiameter, left: pointer.x, top: pointer.y, transform: "translate(-50%, -50%)", background: ink }}
      />
      {showInside && (
        <div className={`pointer-events-none absolute inset-0 flex items-center justify-center font-mono ${insideFont} font-semibold tabular-nums`} style={{ color: ink }}>
          {text}
        </div>
      )}
    </div>
  );

  if (layout === "bare") return dial;

  if (layout === "inline") {
    return (
      <div className="flex items-center gap-2 select-none">
        {dial}
        <div className="flex min-w-[52px] flex-col gap-0.5 leading-none">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--muted)]">{label}</span>
          <span className="font-mono text-[11px] font-semibold tabular-nums" style={{ color: ink }}>
            {fullText}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 select-none">
      {dial}
      <span className="font-mono text-[10px] font-medium uppercase leading-[12px] tracking-[0.14em] text-[var(--muted)]">{label}</span>
    </div>
  );
}
