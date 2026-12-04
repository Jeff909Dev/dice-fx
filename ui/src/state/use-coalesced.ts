import { useEffect, useRef, useState } from "react";

/** How long a released knob may show its own value while the engine's state catches up. */
const SETTLE_MS = 400;

/**
 * A continuous control over engine-owned state. While dragging, the control
 * shows its own value and sends at most one command per animation frame
 * (Stepista's FrameCoalescer); a moment after release it hands back to the
 * engine's value, which has caught up by then, so the knob never snaps back.
 */
export function useCoalesced(engineValue: number, commit: (value: number) => void) {
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });

  const flush = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (pending.current === null) return;
    commitRef.current(pending.current);
    pending.current = null;
  };

  const onChange = (value: number) => {
    if (settle.current) clearTimeout(settle.current);
    setDraft(value);
    pending.current = value;
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };

  const onGestureEnd = () => {
    flush();
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => setDraft(null), SETTLE_MS);
  };

  useEffect(
    () => () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      if (settle.current) clearTimeout(settle.current);
    },
    [],
  );

  return { value: draft ?? engineValue, onChange, onGestureEnd };
}
