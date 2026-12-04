import { STEP_FX_KINDS, type StepFxKind } from "@shared/contract";
import { defaultStepFx, paintStep } from "@shared/step-fx";
import { describe, expect, it } from "vitest";
import { strokeChange, type GridPointer, type Stroke } from "./step-stroke";

const cell = (kind: StepFxKind, step: number) => ({ row: STEP_FX_KINDS.indexOf(kind), step });
const down = (kind: StepFxKind, step: number): GridPointer => ({ type: "down", button: 0, cell: cell(kind, step), step });
/** A drag while the grid holds the pointer: the events target the grid, not a cell. */
const drag = (step: number): GridPointer => ({ type: "move", button: -1, cell: null, step });
const up = (step: number): GridPointer => ({ type: "end", button: 0, cell: null, step });
/**
 * The primary button released or pressed while WebKit still counts the pointer as pressed: a move that
 * names button 0 (Pointer Events, chorded buttons). WebKit reads the buttons from the system as it handles
 * the release, so it sends this when the button is down again by then, or another button is held.
 */
const releasedAsMove = (step: number): GridPointer => ({ type: "move", button: 0, cell: null, step });
const pressedAsMove = (kind: StepFxKind, step: number): GridPointer => ({ type: "move", button: 0, cell: cell(kind, step), step });

/** The grid after these events, as StepGrid paints it: the painted steps of each row that has any. */
function painted(events: GridPointer[]) {
  let fx = defaultStepFx();
  let stroke: Stroke | null = null;
  for (const e of events) {
    const next = strokeChange(fx, stroke, e);
    stroke = next.stroke;
    for (const c of next.paint) fx = paintStep(fx, STEP_FX_KINDS[c.row] as StepFxKind, c.step, c.on);
  }
  return Object.fromEntries(STEP_FX_KINDS.filter((k) => fx.rows[k].steps.length).map((k) => [k, fx.rows[k].steps]));
}

describe("a paint stroke on the STEP FX grid", () => {
  it("paints the mock's demo pattern with four drags", () => {
    expect(
      painted([down("gate", 2), drag(3), up(3), down("gate", 6), drag(7), up(7), down("filter", 8), drag(11), up(11), down("reverse", 12), drag(15), up(15)]),
    ).toEqual({ reverse: [12, 13, 14, 15], gate: [2, 3, 6, 7], filter: [8, 9, 10, 11] });
  });

  it("ends where WebKit reports the release as a move, and the next press starts its own stroke", () => {
    // shots-real's drags with the button down again as WebKit handles the filter drag's release.
    expect(
      painted([
        down("gate", 2),
        drag(3),
        up(3),
        down("gate", 6),
        drag(7),
        up(7),
        down("filter", 8),
        drag(11),
        releasedAsMove(11),
        pressedAsMove("reverse", 12),
        drag(15),
        up(15),
      ]),
    ).toEqual({ reverse: [12, 13, 14, 15], gate: [2, 3, 6, 7], filter: [8, 9, 10, 11] });
    // A quick second press on the same row does not join the two strokes.
    expect(painted([down("gate", 2), drag(3), releasedAsMove(3), pressedAsMove("gate", 6), drag(7), up(7)])).toEqual({ gate: [2, 3, 6, 7] });
  });

  it("paints from a press that WebKit reports as a move after a click whose release it read as held", () => {
    expect(painted([pressedAsMove("gate", 2), drag(3), up(3)])).toEqual({ gate: [2, 3] });
  });

  it("ends when the primary button is released while another stays held", () => {
    const rightPressed: GridPointer = { type: "move", button: 2, cell: null, step: 2 };
    const rightReleased: GridPointer = { type: "end", button: 2, cell: null, step: 6 };
    expect(painted([down("gate", 2), rightPressed, drag(3), releasedAsMove(3), drag(6), rightReleased])).toEqual({ gate: [2, 3] });
  });
});
