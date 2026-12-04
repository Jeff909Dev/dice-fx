import { LEVEL_FLOOR_DB } from "@shared/contract";

/** A meter's level in dBFS (levelDb of shared/meter.ts): the peak and the RMS. */
export type Level = { peak: number; rms: number };
/** The footer's two meters at one frame: the input and the output. */
export type Levels = { input: Level; output: Level };

/** The bar falls with this time constant once the level drops: 63 % of the way down in 300 ms. */
export const METER_RELEASE_MS = 300;
/** The peak line keeps the highest peak this long, then falls as the bar does. */
export const METER_HOLD_MS = 1000;
/** From here up the meter draws in the danger red. */
export const METER_HOT_DB = -3;

/**
 * IEC 60268-18's deflection, the scale most DAW meters draw, from LEVEL_FLOOR_DB at the bottom to
 * 0 dBFS at the top: -20 to 0 dB take half the bar, where a lane's level lives.
 */
const SCALE: readonly (readonly [db: number, percent: number])[] = [
  [LEVEL_FLOOR_DB, 2.5],
  [-50, 7.5],
  [-40, 15],
  [-30, 30],
  [-20, 50],
  [0, 100],
];

/** How much of the meter's height a level fills, 0 at the floor (silence) to 1 from 0 dBFS. */
export function meterFraction(db: number): number {
  const [floor, bottom] = SCALE[0] ?? [LEVEL_FLOOR_DB, 0];
  if (!(db > floor)) return 0;
  for (let i = 1; i < SCALE.length; i++) {
    const [d1, p1] = SCALE[i] ?? [0, 100];
    const [d0, p0] = SCALE[i - 1] ?? [floor, bottom];
    if (db <= d1) return (p0 + ((db - d0) / (d1 - d0)) * (p1 - p0) - bottom) / (100 - bottom);
  }
  return 1;
}

/** What a meter shows, in dBFS: the bar's peak and RMS, the peak line and since when it holds, and the last step's time. */
export type MeterShown = { peak: number; rms: number; hold: number; heldAt: number; at: number };

export const SILENT_METER: MeterShown = { peak: LEVEL_FLOOR_DB, rms: LEVEL_FLOOR_DB, hold: LEVEL_FLOOR_DB, heldAt: -Infinity, at: -Infinity };

/**
 * The meter's ballistics, a display matter, at each frame (`level` undefined: silence): a
 * level that rises shows at once, one that falls is followed down with METER_RELEASE_MS's time
 * constant; the peak line takes any higher peak at once, holds it METER_HOLD_MS, then falls toward
 * the bar the same way.
 */
export function meterStep(shown: MeterShown, level: Level | undefined, now: number): MeterShown {
  const keep = Math.exp(-Math.max(0, now - shown.at) / METER_RELEASE_MS);
  const follow = (was: number, to: number) => (to >= was ? to : to + (was - to) * keep);
  const input = level?.peak ?? LEVEL_FLOOR_DB;
  const peak = follow(shown.peak, input);
  const rms = Math.min(peak, follow(shown.rms, level?.rms ?? LEVEL_FLOOR_DB));
  if (input >= shown.hold) return { peak, rms, hold: input, heldAt: now, at: now };
  const hold = now - shown.heldAt < METER_HOLD_MS ? shown.hold : follow(shown.hold, peak);
  return { peak, rms, hold, heldAt: shown.heldAt, at: now };
}

export type LevelFeed = {
  /** A frame's levels arrived at `now` (performance.now()). */
  update(levels: Levels, now: number): void;
  /** The meters listen here; never through React state, which would re-render 30 times a second. */
  subscribe(fn: (levels: Levels, now: number) => void): () => void;
};

export function createLevelFeed(): LevelFeed {
  const listeners = new Set<(levels: Levels, now: number) => void>();
  return {
    update(levels, now) {
      listeners.forEach((fn) => fn(levels, now));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
