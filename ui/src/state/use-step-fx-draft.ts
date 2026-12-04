import type { StepFx } from "@shared/contract";
import { gridOf, normalizeStepFx } from "@shared/step-fx";
import { useEffect, useRef, useState } from "react";
import { useEngine } from "./use-engine";

/** How long a finished gesture may show its own grid if the engine's never comes back the same. */
const SETTLE_MS = 400;

/** An edit of the grid: the panel's controls hand these to change and commit. */
export type StepFxEdit = (edit: (fx: StepFx) => StepFx) => void;

const same = (a: StepFx, b: StepFx) => JSON.stringify(normalizeStepFx(a)) === JSON.stringify(normalizeStepFx(b));

/**
 * The step grid as the panel paints it. A change shows at once (a local draft) and its grid goes
 * to the engine (step.setGrid) at most once per animation frame. The draft gives way to the
 * engine's grid as soon as the engine shows the same one. The rows' on, amount and option are host
 * parameters: they go through param.set, not here.
 */
export function useStepFxDraft(engine: StepFx) {
  const { send } = useEngine();
  const [draft, setDraft] = useState<StepFx | null>(null);
  const [seen, setSeen] = useState(engine);
  if (seen !== engine) {
    setSeen(engine);
    if (draft && same(draft, engine)) setDraft(null);
  }
  const shown = draft ?? engine;

  /** What is on screen, for handlers that run before the next render. */
  const shownRef = useRef(shown);
  /** The grid as the open gesture left it; null between gestures. */
  const working = useRef<StepFx | null>(null);
  const gesture = useRef(false);
  const dirty = useRef(false);
  const frame = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    shownRef.current = shown;
  });

  const flush = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (!dirty.current || !working.current || !gesture.current) return;
    dirty.current = false;
    void send({ type: "step.setGrid", grid: gridOf(working.current) });
  };

  const clearSettle = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = null;
  };

  /** Edits the grid inside the open gesture, opening one if none is. */
  const change: StepFxEdit = (edit) => {
    clearSettle();
    gesture.current = true;
    const next = edit(working.current ?? shownRef.current);
    working.current = next;
    dirty.current = true;
    setDraft(next);
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };

  /** Ends the gesture: its last change goes out now. */
  const end = () => {
    flush();
    working.current = null;
    gesture.current = false;
    clearSettle();
    settle.current = setTimeout(() => setDraft(null), SETTLE_MS);
  };

  /** One change that is a gesture of its own: a click, Enter, a segment. */
  const commit: StepFxEdit = (edit) => {
    if (gesture.current) end();
    change(edit);
    end();
  };

  /** Drops the draft before a command that changes the grid another way (the dice), so it shows at once. */
  const reset = () => {
    if (gesture.current) end();
    clearSettle();
    setDraft(null);
  };

  // A panel closed mid-gesture still sends its last change.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(
    () => () => {
      flushRef.current();
      if (settle.current) clearTimeout(settle.current);
    },
    [],
  );

  return { fx: shown, change, end, commit, reset };
}
