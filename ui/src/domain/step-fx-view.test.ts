import { defaultStepFx, paintStep, stepAt } from "@shared/step-fx";
import { describe, expect, it } from "vitest";
import { clearSteps, newSeed, paintedSteps, stepEmphasis } from "./step-fx-view";

describe("STEP FX view", () => {
  it("emphasises each bar's first step, then each beat's, at every rate", () => {
    const mark = { bar: "|", beat: ":", off: "." } as const;
    const row = (rate: "1/8" | "1/16" | "1/32", n: number) => Array.from({ length: n }, (_, s) => mark[stepEmphasis({ rate }, s)]).join("");
    expect(row("1/16", 32)).toBe("|...:...:...:...|...:...:...:...");
    expect(row("1/8", 16)).toBe("|.:.:.:.|.:.:.:.");
    expect(row("1/32", 32)).toBe("|.......:.......:.......:.......");
  });

  it("follows the transport: the pattern is anchored to ppq 0 and repeats every patternBeats", () => {
    const fx = { steps: 16 as const, rate: "1/16" as const };
    expect(stepAt(fx, 0)).toBe(0);
    expect(stepAt(fx, 0.26)).toBe(1);
    expect(stepAt(fx, 4.0)).toBe(0);
    expect(stepAt(fx, 7.9)).toBe(15);
    expect(stepAt({ steps: 32, rate: "1/32" }, 1.5)).toBe(12);
    expect(stepAt({ steps: 32, rate: "1/8" }, 15.9)).toBe(31);
    // Before ppq 0 it runs backwards as it runs forward, as the engine plays it (shared/golden/step-at.json).
    expect(stepAt(fx, -2)).toBe(8);
  });

  it("clears every row and keeps its settings", () => {
    let fx = paintStep(paintStep(defaultStepFx(), "gate", 3, true), "echo", 15, true);
    fx = { ...fx, rows: { ...fx.rows, echo: { ...fx.rows.echo, on: false, amount: 0.9, option: 0 } } };
    expect(paintedSteps(fx)).toBe(2);
    const cleared = clearSteps(fx);
    expect(paintedSteps(cleared)).toBe(0);
    expect(cleared.rows.echo).toEqual({ on: false, steps: [], amount: 0.9, option: 0 });
    expect([cleared.steps, cleared.rate]).toEqual([fx.steps, fx.rate]);
  });

  it("deals seeds of 32 bits", () => {
    const seeds = Array.from({ length: 200 }, newSeed);
    expect(seeds.every((s) => Number.isInteger(s) && s >= 0 && s < 2 ** 32)).toBe(true);
    expect(new Set(seeds).size).toBeGreaterThan(190);
    expect(seeds.some((s) => s >= 2 ** 31)).toBe(true);
  });
});
