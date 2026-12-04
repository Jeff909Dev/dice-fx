/**
 * The spectrogram's colours, as tables the painter reads per pixel: no amber anywhere (the amber
 * budget is the logo and the playhead), the output in its tone and the input in its own, both from
 * SIDE_TONES, as the meters and the strip draw them.
 */

import { SPECTRUM_DB } from "@shared/contract";
import { mix, parseHex } from "../../theme/color";
import { DISPLAY_BG, SIDE_TONES, STEREO_TONE } from "../../theme/tones";
import { DB_STEPS, levelShare } from "./geometry";

/** A ramp: colours at shares 0..1 of DISPLAY_DB, mixed in sRGB between them. */
export type Stops = readonly (readonly [share: number, color: string])[];

/** From the display's black up through `tone`, to near white at the top: the loud parts read at a glance. */
const ramp = (tone: string): Stops => [
  [0, DISPLAY_BG],
  [0.4, mix(DISPLAY_BG, tone, 0.16)],
  [0.66, mix(DISPLAY_BG, tone, 0.55)],
  [0.86, tone],
  [1, mix(tone, "#ffffff", 0.72)],
];

export const OUTPUT_STOPS = ramp(SIDE_TONES.output.peak);
export const INPUT_STOPS = ramp(SIDE_TONES.input.peak);
export const STEREO_STOPS = ramp(STEREO_TONE);

export function rampColor(stops: Stops, share: number): string {
  const s = Math.min(1, Math.max(0, share));
  for (let i = 1; i < stops.length; i++) {
    const [s1, c1] = stops[i]!;
    const [s0, c0] = stops[i - 1]!;
    if (s <= s1) return mix(c0, c1, s1 === s0 ? 1 : (s - s0) / (s1 - s0));
  }
  return stops[stops.length - 1]![1];
}

const put = (table: Uint8ClampedArray, at: number, hex: string) => {
  const { r, g, b } = parseHex(hex);
  table[at] = r;
  table[at + 1] = g;
  table[at + 2] = b;
  table[at + 3] = 255;
};

/** RGBA for each whole dB (geometry's dbIndex), from SPECTRUM_DB.floor up. */
export function dbTable(stops: Stops): Uint8ClampedArray {
  const table = new Uint8ClampedArray(DB_STEPS * 4);
  for (let i = 0; i < DB_STEPS; i++) put(table, i * 4, rampColor(stops, levelShare(SPECTRUM_DB.floor + i)));
  return table;
}

/** How strongly a cut shows its ghost: none under 3 dB of the ramp, all of it from about 20 dB. */
const ghostWeight = (cut: number) => {
  const x = Math.min(1, Math.max(0, (cut - 0.04) / 0.24));
  return x * x * (3 - 2 * x);
};

/** The input's ghost: its own tone, a step dimmer, so it reads as what was there, never as what plays. */
const GHOST_STOPS: Stops = ramp(mix(DISPLAY_BG, SIDE_TONES.input.peak, 0.82)).slice(0, 4);

/**
 * The ghost compare, RGBA for each pair (output dB, input dB) at (o * DB_STEPS + i) * 4: the
 * output in its ramp, and where the effect took energy away (the input louder than the output),
 * the input's ghost in its grey-blue over it, as strong as the cut is deep.
 */
/** How much of each pixel (output dB, input dB) at o * DB_STEPS + i is the input's ghost, 0..1. */
export function ghostWeights(): Float32Array {
  const table = new Float32Array(DB_STEPS * DB_STEPS);
  for (let o = 0; o < DB_STEPS; o++)
    for (let i = 0; i < DB_STEPS; i++) table[o * DB_STEPS + i] = ghostWeight(levelShare(SPECTRUM_DB.floor + i) - levelShare(SPECTRUM_DB.floor + o));
  return table;
}

export function ghostTable(): Uint8ClampedArray {
  const table = new Uint8ClampedArray(DB_STEPS * DB_STEPS * 4);
  for (let o = 0; o < DB_STEPS; o++) {
    const out = levelShare(SPECTRUM_DB.floor + o);
    const base = rampColor(OUTPUT_STOPS, out);
    for (let i = 0; i < DB_STEPS; i++) {
      const inp = levelShare(SPECTRUM_DB.floor + i);
      const w = ghostWeight(inp - out);
      put(table, (o * DB_STEPS + i) * 4, w > 0 ? mix(base, rampColor(GHOST_STOPS, inp), w) : base);
    }
  }
  return table;
}

/** The side over the mid, in whole dB, from which the stereo tint starts, and where it is full. */
const STEREO_FROM_DB = -18;
const STEREO_FULL_DB = 6;
/** How much the stereo tone takes of a pixel at its fullest: the output's own level still reads under it. */
const STEREO_MAX = 0.95;
/** The widest gap between the side and the mid, in whole dB: the weights run from -STEREO_SPAN to +STEREO_SPAN. */
const STEREO_SPAN = DB_STEPS - 1;

/**
 * The stereo tint's weight for each whole dB the output's side sits over its mid, at index
 * d + STEREO_SPAN: none from 18 dB under (a centred sound, WIDTH 0, a mix's usual faint width),
 * growing in a straight line through the side as loud as the mid (three quarters) to its fullest
 * 6 dB over it, so WIDTH 2's 6 dB more tints more than WIDTH 1 even where the source is already
 * as wide as a pan makes it.
 */
export function stereoWeights(): Float32Array {
  const table = new Float32Array(2 * STEREO_SPAN + 1);
  for (let i = 0; i < table.length; i++) {
    const d = i - STEREO_SPAN;
    table[i] = STEREO_MAX * Math.min(1, Math.max(0, (d - STEREO_FROM_DB) / (STEREO_FULL_DB - STEREO_FROM_DB)));
  }
  return table;
}

/** Index into stereoWeights for the side `sideDb` over the mid `midDb`. */
export const stereoIndex = (sideDb: number, midDb: number) => Math.max(0, Math.min(2 * STEREO_SPAN, Math.round(sideDb - midDb) + STEREO_SPAN));
