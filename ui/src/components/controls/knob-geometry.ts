/**
 * Knob geometry ported from Stepista 2.0.2 (`controls/knob-geometry.ts`): a
 * 270 deg arc starting at -135 deg, clock convention (0 deg = up, clockwise).
 * The bipolar arc is drawn from the top (the zero) to the value.
 */

const START_DEG = -135;
const SWEEP_RANGE_DEG = 270;

export type Arc = {
  /** Where the value arc starts: the minimum, or the top for a bipolar knob. */
  fromDeg: number;
  /** Where it ends, and where the pointer sits. */
  pointerDeg: number;
};

export const TRACK = { fromDeg: START_DEG, toDeg: START_DEG + SWEEP_RANGE_DEG } as const;

function ratioFor(value: number, min: number, max: number): number {
  const range = max - min;
  if (range === 0) return 0;
  return Math.min(1, Math.max(0, (value - min) / range));
}

export function arcFor(value: number, min: number, max: number, bipolar = false): Arc {
  const pointerDeg = START_DEG + ratioFor(value, min, max) * SWEEP_RANGE_DEG;
  return { fromDeg: bipolar ? START_DEG + SWEEP_RANGE_DEG / 2 : START_DEG, pointerDeg };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: round(cx + r * Math.sin(rad)), y: round(cy - r * Math.cos(rad)) };
}

/** SVG arc path between two angles; empty when the sweep is zero or any input is not finite. */
export function describeArc(cx: number, cy: number, r: number, fromDeg: number, toDeg: number): string {
  if (![cx, cy, r, fromDeg, toDeg].every(Number.isFinite) || fromDeg === toDeg) return "";
  const start = polarToCartesian(cx, cy, r, fromDeg);
  const end = polarToCartesian(cx, cy, r, toDeg);
  const sweep = toDeg - fromDeg;
  const largeArc = Math.abs(sweep) > 180 ? 1 : 0;
  const sweepFlag = sweep >= 0 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${round(r)} ${round(r)} 0 ${largeArc} ${sweepFlag} ${end.x} ${end.y}`;
}

/** Snap to `step` (and to the range) so a drag never produces 0.30000000000000004. */
export function quantize(value: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  if (step <= 0) return clamped;
  const snapped = Math.round((clamped - min) / step) * step + min;
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
  return Math.min(max, Math.max(min, Number(snapped.toFixed(decimals))));
}
