// The spectrogram's bands and levels (contract.ts § The spectrogram). The engine mirrors both in
// plugin/src/domain/Spectrum.h; shared/golden/spectrum-bands.json and spectrum-db.json pin them.

import { SPECTRUM_BANDS, SPECTRUM_DB, SPECTRUM_MAX_HZ, SPECTRUM_MIN_HZ } from "./contract";

/** The SPECTRUM_BANDS + 1 band edges in Hz, log-spaced from SPECTRUM_MIN_HZ to SPECTRUM_MAX_HZ. */
export function spectrumEdges(): number[] {
  const ratio = SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ;
  return Array.from({ length: SPECTRUM_BANDS + 1 }, (_, k) => SPECTRUM_MIN_HZ * ratio ** (k / SPECTRUM_BANDS));
}

/** A band's power as its level: 10·log10, rounded to a whole dB, inside SPECTRUM_DB. */
export function spectrumDb(power: number): number {
  if (!(power > 0)) return SPECTRUM_DB.floor;
  return Math.min(SPECTRUM_DB.ceil, Math.max(SPECTRUM_DB.floor, Math.round(10 * Math.log10(power))));
}
