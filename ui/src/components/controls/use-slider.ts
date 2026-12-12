import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { dragPhase } from "../../domain/drag-phase";
import { quantize } from "./knob-geometry";

export type SliderProps = {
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
  wheel?: boolean;
};

/** A wheel gesture ends this long after its last tick: one step of the history, however many ticks. */
const WHEEL_GESTURE_MS = 300;
/** How long a bare dial keeps showing its value after a drag, a key or the wheel changed it. */
const SHOW_VALUE_MS = 1000;
/** The steps a key moves the value; Shift makes an arrow ten. Home and End go to the ends. */
const KEY_STEPS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };

/** Knobs and vertical faders share the same drag, wheel, key and reset gestures. */
export function useSlider({ value, onChange, onGestureEnd, min, max, step, nudge, defaultValue, wheel = true }: SliderProps) {
  const controlRef = useRef<HTMLDivElement>(null);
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
    const el = controlRef.current;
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
      if (drag.current) latest.current.onGestureEnd?.();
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

  return {
    valueShown,
    bindings: {
      ref: controlRef,
      role: "slider",
      tabIndex: 0,
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": value,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onDoubleClick,
      onKeyDown,
    },
  };
}
