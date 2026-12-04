import { STEP_FX_KINDS, type StepFx, type StepFxKind } from "@shared/contract";
import { defaultStepFx, normalizeStepFx, paintStep } from "@shared/step-fx";
import { describe, expect, it } from "vitest";
import { strokeChange, type Stroke } from "./step-stroke";

/** The rows that hold `step`, in grid order. */
const holding = (fx: StepFx, step: number) => STEP_FX_KINDS.filter((k) => fx.rows[k].steps.includes(step));
const paint = (fx: StepFx, cells: readonly [StepFxKind, number][]) => cells.reduce((f, [k, s]) => paintStep(f, k, s, true), fx);

describe("painting STEP FX, with the grid's precedence rules", () => {
  it("lets a step play one of tape, reverse and repeat: the one painted last takes it from the other two", () => {
    let fx = paint(defaultStepFx(), [
      ["repeat", 4],
      ["reverse", 4],
    ]);
    expect(holding(fx, 4)).toEqual(["reverse"]);
    fx = paintStep(fx, "tape", 4, true);
    expect(holding(fx, 4)).toEqual(["tape"]);
    fx = paintStep(fx, "repeat", 4, true);
    expect(holding(fx, 4)).toEqual(["repeat"]);
  });

  it("stacks the rows that process the sound on top of the one that moves where it reads", () => {
    const fx = paint(defaultStepFx(), [
      ["tape", 2],
      ["gate", 2],
      ["filter", 2],
      ["crush", 2],
      ["echo", 2],
      ["verb", 2],
    ]);
    expect(holding(fx, 2)).toEqual(["tape", "gate", "filter", "crush", "echo", "verb"]);
    expect(holding(paintStep(fx, "reverse", 2, true), 2)).toEqual(["reverse", "gate", "filter", "crush", "echo", "verb"]);
  });

  it("clears only the cell it is told to, and a clear never brings back what a paint took", () => {
    const fx = paint(defaultStepFx(), [
      ["repeat", 9],
      ["tape", 9],
      ["gate", 9],
    ]);
    const cleared = paintStep(fx, "tape", 9, false);
    expect(holding(cleared, 9)).toEqual(["gate"]);
    expect(paintStep(cleared, "gate", 3, false)).toEqual(cleared);
  });

  it("keeps tape, then reverse, then repeat when a grid from elsewhere holds several on one step", () => {
    const fx = defaultStepFx();
    const crowded: StepFx = { ...fx, rows: { ...fx.rows, repeat: { ...fx.rows.repeat, steps: [1, 5] }, reverse: { ...fx.rows.reverse, steps: [1, 5, 6] }, tape: { ...fx.rows.tape, steps: [5] } } };
    const kept = normalizeStepFx(crowded);
    expect([holding(kept, 1), holding(kept, 5), holding(kept, 6)]).toEqual([["reverse"], ["tape"], ["reverse"]]);
  });

  it("paints a drag along a row with the same precedence, cell by cell", () => {
    let fx = paint(defaultStepFx(), [
      ["reverse", 1],
      ["reverse", 2],
      ["reverse", 3],
    ]);
    let stroke: Stroke | null = null;
    const move = (type: "down" | "move" | "end", step: number) => {
      const next = strokeChange(fx, stroke, { type, button: type === "move" ? -1 : 0, cell: { row: STEP_FX_KINDS.indexOf("repeat"), step }, step });
      stroke = next.stroke;
      for (const c of next.paint) fx = paintStep(fx, STEP_FX_KINDS[c.row]!, c.step, c.on);
    };
    move("down", 0);
    move("move", 1);
    move("move", 2);
    move("end", 2);
    expect([0, 1, 2, 3].map((s) => holding(fx, s).join())).toEqual(["repeat", "repeat", "repeat", "reverse"]);
  });
});
