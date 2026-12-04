// A paint drag on the STEP FX grid as data: what each pointer event does to it and the cells it
// paints. The grid (components/step-fx/step-grid.tsx) reads each event into a GridPointer.

import { STEP_FX_KINDS, type StepFx } from "@shared/contract";
import { dragPhase, type DragPhase } from "./drag-phase";

/** A paint drag: the row it paints, on or off, and the last column it reached. */
export type Stroke = { row: number; on: boolean; last: number };

/** A pointer event as the grid reads it. */
export type GridPointer = {
  type: DragPhase;
  /** The button whose state changed, -1 for none (Pointer Events). */
  button: number;
  /** The cell the event targets: null on a gap between cells, or on the grid while it holds the pointer. */
  cell: { row: number; step: number } | null;
  /** The column under the pointer's x. */
  step: number;
};

export type StrokePaint = { row: number; step: number; on: boolean };

/** What one event does: the stroke after it, the cells it paints, and whether a stroke ended or began. */
export type StrokeChange = { stroke: Stroke | null; paint: StrokePaint[]; ended: boolean; began: boolean };

const nothing = (stroke: Stroke | null): StrokeChange => ({ stroke, paint: [], ended: false, began: false });

/** A press toggles the cell and opens a stroke of that value; a move paints its row up to the pointer's column. */
export function strokeChange(fx: StepFx, stroke: Stroke | null, event: GridPointer): StrokeChange {
  const p: GridPointer = { ...event, type: dragPhase(event.type, event.button, stroke !== null) };
  if (p.type === "end") return { stroke: null, paint: [], ended: stroke !== null, began: false };
  if (p.type === "down") {
    const kind = p.cell ? STEP_FX_KINDS[p.cell.row] : undefined;
    if (p.button !== 0 || !p.cell || !kind) return nothing(stroke);
    const { row, step } = p.cell;
    const on = !fx.rows[kind].steps.includes(step);
    return { stroke: { row, on, last: step }, paint: [{ row, step, on }], ended: false, began: true };
  }
  if (!stroke || p.step === stroke.last) return nothing(stroke);
  // A fast drag skips columns: paint every one it crossed.
  const dir = p.step > stroke.last ? 1 : -1;
  const paint: StrokePaint[] = [];
  for (let i = stroke.last + dir; i !== p.step + dir; i += dir) paint.push({ row: stroke.row, step: i, on: stroke.on });
  return { stroke: { ...stroke, last: p.step }, paint, ended: false, began: false };
}
