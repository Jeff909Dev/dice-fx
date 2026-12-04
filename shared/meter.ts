import { LEVEL_FLOOR_DB } from "./contract";

/**
 * A meter's level rule: 20·log10 of an amplitude, in dBFS, rounded half up to 0.1 dB
 * and never under LEVEL_FLOOR_DB, where silence (0) sits too. An RMS is the amplitude of the square
 * root of its mean square. The footer's meters read a SpectrumSide's min, max and rms through it,
 * and shared/golden/level-db.json pins it for the engine (plugin/src/domain/Spectrum.h) too.
 */
export function levelDb(amplitude: number): number {
  if (!(amplitude > 0)) return LEVEL_FLOOR_DB;
  return Math.max(LEVEL_FLOOR_DB, Math.floor(200 * Math.log10(amplitude) + 0.5) / 10);
}
