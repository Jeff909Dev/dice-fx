/** BUILD before the levers, for smoothed b in [0, 1]. See contract.ts § BUILD UPS. */
export function buildMacro(b: number) {
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return {
    filter: b,
    noise: clamp((b - 0.25) / 0.75),
    roll: clamp(2 * b - 1),
    cycles: b < 0.7 ? 1 : b < 0.85 ? 2 : b < 0.95 ? 4 : 8,
    verb: 0.6 * b * b,
    pitch: 12 * clamp(4 * b - 3) ** 2,
  };
}
