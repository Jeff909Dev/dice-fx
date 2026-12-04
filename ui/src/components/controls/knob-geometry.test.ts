import { describe, expect, it } from "vitest";
import { arcFor, describeArc, polarToCartesian, quantize, TRACK } from "./knob-geometry";

describe("knob geometry", () => {
  it("sweeps 270 degrees from -135", () => {
    expect(TRACK).toEqual({ fromDeg: -135, toDeg: 135 });
    expect(arcFor(0, 0, 1)).toEqual({ fromDeg: -135, pointerDeg: -135 });
    expect(arcFor(1, 0, 1)).toEqual({ fromDeg: -135, pointerDeg: 135 });
    expect(arcFor(5, 0, 1).pointerDeg).toBe(135);
  });

  it("starts a bipolar arc at the top, so zero draws nothing", () => {
    expect(arcFor(0, -1, 1, true)).toEqual({ fromDeg: 0, pointerDeg: 0 });
    expect(arcFor(-1, -1, 1, true)).toEqual({ fromDeg: 0, pointerDeg: -135 });
    expect(arcFor(0.5, -1, 1, true).pointerDeg).toBeCloseTo(67.5, 10);
  });

  it("uses the clock convention for points", () => {
    expect(polarToCartesian(10, 10, 5, 0)).toEqual({ x: 10, y: 5 });
    expect(polarToCartesian(10, 10, 5, 90)).toEqual({ x: 15, y: 10 });
  });

  it("describes arcs in both directions and nothing for a zero sweep", () => {
    expect(describeArc(23, 23, 22, -135, 135)).toBe("M 7.444 38.556 A 22 22 0 1 1 38.556 38.556");
    expect(describeArc(23, 23, 22, 0, -90)).toBe("M 23 1 A 22 22 0 0 0 1 23");
    expect(describeArc(23, 23, 22, 0, 0)).toBe("");
    expect(describeArc(23, 23, Number.NaN, 0, 90)).toBe("");
  });

  it("quantizes to the step and the range", () => {
    expect(quantize(0.1 + 0.2, 0, 1, 0.01)).toBe(0.3);
    expect(quantize(4.6, -12, 12, 1)).toBe(5);
    expect(quantize(-20, -12, 12, 1)).toBe(-12);
    expect(quantize(0.37, 0, 1, 0)).toBe(0.37);
  });
});
