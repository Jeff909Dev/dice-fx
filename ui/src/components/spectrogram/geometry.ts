/**
 * Pure spectrogram geometry, no DOM and no canvas: where a frequency and each band sit in device
 * rows, how a level in dB picks a colour, how far the picture scrolls each frame, and which columns
 * a frame paints while the sweep follows the STEP pattern. Every position is a whole device pixel.
 */

import { SPECTRUM_BANDS, SPECTRUM_DB, SPECTRUM_FPS, SPECTRUM_MAX_HZ, SPECTRUM_MIN_HZ } from "@shared/contract";

const LOG_SPAN = Math.log(SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ);

export type DeviceSize = { width: number; height: number; dpr: number };

/**
 * Canvas backing size for a CSS box. The browser's exact device-pixel
 * box (ResizeObserver devicePixelContentBoxSize) wins when it agrees with CSS size x dpr; emulated
 * scale factors (headless Chromium) report the real one instead, so a disagreement falls back to
 * CSS x dpr, floored so the canvas never overflows its box. The caller sizes the canvas's CSS box
 * to exactly backing / dpr, which keeps one canvas pixel per device pixel.
 */
export function deviceSize(cssWidth: number, cssHeight: number, dpr: number, devicePixels?: { width: number; height: number }): DeviceSize {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const w = cssWidth * d;
  const h = cssHeight * d;
  const trusted = devicePixels && Math.abs(devicePixels.width - w) <= 1 && Math.abs(devicePixels.height - h) <= 1;
  return {
    width: Math.max(0, trusted ? devicePixels.width : Math.floor(w + 1e-6)),
    height: Math.max(0, trusted ? devicePixels.height : Math.floor(h + 1e-6)),
    dpr: d,
  };
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Where `hz` sits on the frequency axis: 0 at SPECTRUM_MIN_HZ (the bottom), 1 at SPECTRUM_MAX_HZ
 * (the top), log-spaced as the bands are, so band k spans [k, k + 1) / SPECTRUM_BANDS of it.
 */
export function hzFraction(hz: number): number {
  return clamp01(Math.log(hz / SPECTRUM_MIN_HZ) / LOG_SPAN);
}

/** The frequencies the axis names. */
export const AXIS_TICKS = [
  { hz: 100, label: "100" },
  { hz: 1000, label: "1k" },
  { hz: 10000, label: "10k" },
] as const;

/** The device row of a line at `hz` in a plot `height` rows tall, row 0 at the top. */
export function hzRow(hz: number, height: number): number {
  return Math.min(height - 1, Math.max(0, Math.floor((1 - hzFraction(hz)) * height)));
}

/**
 * For each device row, top first, the two bands it reads between and how far between them. A row
 * at a band's centre reads that band alone; the rows between two centres blend them, so the
 * picture is smooth instead of 64 steps. Rows past the first or last centre read that band.
 */
export type RowMap = { lo: Uint8Array; hi: Uint8Array; t: Float32Array };

export function rowBands(height: number): RowMap {
  const lo = new Uint8Array(height);
  const hi = new Uint8Array(height);
  const t = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const u = Math.min(SPECTRUM_BANDS - 1, Math.max(0, ((height - y - 0.5) / height) * SPECTRUM_BANDS - 0.5));
    const k = Math.floor(u);
    lo[y] = k;
    hi[y] = Math.min(SPECTRUM_BANDS - 1, k + 1);
    t[y] = u - k;
  }
  return { lo, hi, t };
}

/** How many whole dB the colour tables hold: one entry for each, from SPECTRUM_DB.floor to SPECTRUM_DB.ceil. */
export const DB_STEPS = SPECTRUM_DB.ceil - SPECTRUM_DB.floor + 1;

/** A level in dB as its colour-table entry: rounded to a whole dB inside SPECTRUM_DB. */
export function dbIndex(db: number): number {
  if (!(db > SPECTRUM_DB.floor)) return 0;
  return Math.min(DB_STEPS - 1, Math.round(db - SPECTRUM_DB.floor));
}

/**
 * The dB the colours spread over: at `lo` and under it the display's black, from `hi` up the
 * brightest colour. A track's bands live between -70 and -10 dB; the analyser's floor is -90.
 */
export const DISPLAY_DB = { lo: -80, hi: -10 } as const;

/** A level's share of the colour ramp, 0 to 1. */
export function levelShare(db: number): number {
  return clamp01((db - DISPLAY_DB.lo) / (DISPLAY_DB.hi - DISPLAY_DB.lo));
}

/** How long the scrolling picture spans: 6 s, so a knob turned shows before and after at once. */
export const SCROLL_SECONDS = 6;
export const SCROLL_FRAMES = SCROLL_SECONDS * SPECTRUM_FPS;

/**
 * The device pixels frame `n` scrolls the picture: whole pixels, `width / frames` on average, whose
 * sum over any `frames` frames in a row is exactly `width`.
 */
export function scrollShift(n: number, width: number, frames = SCROLL_FRAMES): number {
  if (width <= 0 || frames <= 0) return 0;
  const i = ((n % frames) + frames) % frames;
  return Math.floor(((i + 1) * width) / frames) - Math.floor((i * width) / frames);
}

/**
 * The column the sweep writes at `phase` (0..1 of the pattern, spanPhase), the same column the
 * grid's step sits on, so a step's effect lands above its cell.
 */
export function sweepX(phase: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(width - 1, Math.max(0, Math.floor(phase * width)));
}

/** A run of columns, [x0, x1). */
export type Span = { x0: number; x1: number };

/**
 * The columns a frame paints while the sweep runs: every column after the last frame's `from` up
 * to `to`, wrapping at the pattern's end. With no last column, the same column, or a jump of more
 * than a quarter of the width (a seek, a stall), it paints `to` alone.
 */
export function sweepSpans(from: number | null, to: number, width: number): Span[] {
  if (width <= 0) return [];
  const distance = from === null ? 0 : (((to - from) % width) + width) % width;
  if (distance === 0 || distance > width / 4) return [{ x0: to, x1: to + 1 }];
  const start = (from! + 1) % width;
  if (start <= to) return [{ x0: start, x1: to + 1 }];
  return [
    { x0: start, x1: width },
    { x0: 0, x1: to + 1 },
  ];
}

export type GridLine = { x: number; kind: "beat" | "bar" };

/** The strip's beat and bar lines over a pattern of `beats` beats, on whole pixels; the left edge is skipped. */
export function beatLines(beats: number, width: number): GridLine[] {
  const n = Math.round(beats);
  if (n <= 0 || width <= 0) return [];
  return Array.from({ length: n - 1 }, (_, i) => ({ x: Math.round(((i + 1) * width) / n), kind: (i + 1) % 4 === 0 ? "bar" : "beat" }));
}

/** Breathing room so the loudest peak never touches the strip's centre or edge. */
const HEADROOM = 0.92;

/**
 * A half of the in/out strip: rows from the centre line for the peak and for the RMS body inside
 * it, from shares of the half (0..1, the meters' deflection). Any sound takes at least one row.
 */
export function halfEnvelope(peak: number, rms: number, half: number): { peak: number; rms: number } {
  const amp = Math.max(0, half * HEADROOM);
  const p = clamp01(peak);
  const peakRows = p > 0 ? Math.max(1, Math.round(p * amp)) : 0;
  return { peak: peakRows, rms: Math.min(peakRows, Math.round(Math.min(p, clamp01(rms)) * amp)) };
}
