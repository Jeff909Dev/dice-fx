// What a pointer event does to a drag of the primary button, the one rule of every control that
// drags: the STEP FX grid (step-stroke.ts), the knobs and the Arrange's editable map.

/** A pointer event as a drag reads it: the primary pressed, the pointer moved, the primary let go. */
export type DragPhase = "down" | "move" | "end";

/**
 * The phase of an event of type `type`. A move that names button 0 is the primary released or
 * pressed while the pointer still counts as pressed (Pointer Events, chorded buttons). WebKit reads
 * the buttons from the system as it handles a release, so it sends this when another button is
 * held, or the button is down again by then: it ends the drag that is on, or starts one.
 */
export function dragPhase(type: DragPhase, button: number, dragging: boolean): DragPhase {
  return type === "move" && button === 0 ? (dragging ? "end" : "down") : type;
}
