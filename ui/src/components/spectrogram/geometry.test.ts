import { SPECTRUM_BANDS, SPECTRUM_DB, SPECTRUM_MAX_HZ, SPECTRUM_MIN_HZ } from "@shared/contract";
import { spectrumEdges } from "@shared/spectrum";
import { describe, expect, it } from "vitest";
import { spanPhase } from "../../transport/clock";
import {
  beatLines,
  DB_STEPS,
  dbIndex,
  deviceSize,
  DISPLAY_DB,
  halfEnvelope,
  hzFraction,
  hzRow,
  levelShare,
  rowBands,
  SCROLL_FRAMES,
  scrollShift,
  sweepSpans,
  sweepX,
  type Span,
} from "./geometry";

const columns = (spans: Span[]) => spans.flatMap(({ x0, x1 }) => Array.from({ length: x1 - x0 }, (_, i) => x0 + i));

describe("the frequency axis", () => {
  it("runs log-spaced from 30 Hz at the bottom to 20 kHz at the top, each band an equal slice of it", () => {
    expect(hzFraction(SPECTRUM_MIN_HZ)).toBe(0);
    expect(hzFraction(SPECTRUM_MAX_HZ)).toBe(1);
    expect(hzFraction(10)).toBe(0);
    expect(hzFraction(40000)).toBe(1);
    const edges = spectrumEdges();
    for (let k = 0; k <= SPECTRUM_BANDS; k++) expect(hzFraction(edges[k]!)).toBeCloseTo(k / SPECTRUM_BANDS, 9);
  });

  it("draws 100, 1k and 10k on the rows their frequencies fall on", () => {
    const height = 640;
    const row = (hz: number) => Math.floor((1 - Math.log(hz / 30) / Math.log(20000 / 30)) * height);
    expect([hzRow(100, height), hzRow(1000, height), hzRow(10000, height)]).toEqual([row(100), row(1000), row(10000)]);
    expect([hzRow(SPECTRUM_MAX_HZ, height), hzRow(SPECTRUM_MIN_HZ, height)]).toEqual([0, height - 1]);
  });

  it("gives each row of a 64-row plot one band, the highest on top", () => {
    const rows = rowBands(SPECTRUM_BANDS);
    for (let y = 0; y < SPECTRUM_BANDS; y++) {
      expect(rows.lo[y]).toBe(SPECTRUM_BANDS - 1 - y);
      expect(rows.t[y]).toBeCloseTo(0, 6);
    }
  });

  it("blends the two bands around a row of a taller plot, so a row on a band's centre reads that band", () => {
    // Nine rows a band: each band's centre falls on a row's centre.
    const height = 9 * SPECTRUM_BANDS;
    const rows = rowBands(height);
    const read = (y: number, bands: number[]) => bands[rows.lo[y]!]! * (1 - rows.t[y]!) + bands[rows.hi[y]!]! * rows.t[y]!;
    const ramp = Array.from({ length: SPECTRUM_BANDS }, (_, k) => k);
    for (let y = 1; y < height; y++) expect(read(y, ramp)).toBeLessThanOrEqual(read(y - 1, ramp));
    // Band 20's centre is 20.5 / 64 of the way up.
    expect(read(height - 1 - Math.floor((20.5 / SPECTRUM_BANDS) * height), ramp)).toBeCloseTo(20, 6);
    // The row a 1 kHz line sits on reads the band that holds 1 kHz.
    const band1k = spectrumEdges().findIndex((e, k, all) => e <= 1000 && 1000 < all[k + 1]!);
    expect(Math.round(read(hzRow(1000, height), ramp))).toBe(band1k);
  });
});

describe("the levels", () => {
  it("index each whole dB of SPECTRUM_DB, the floor and anything under or not a number at 0", () => {
    expect(DB_STEPS).toBe(SPECTRUM_DB.ceil - SPECTRUM_DB.floor + 1);
    expect([dbIndex(SPECTRUM_DB.floor), dbIndex(-120), dbIndex(Number.NaN), dbIndex(SPECTRUM_DB.ceil), dbIndex(6)]).toEqual([0, 0, 0, DB_STEPS - 1, DB_STEPS - 1]);
    expect(dbIndex(-45.4)).toBe(-45 - SPECTRUM_DB.floor);
  });

  it("spread the display's range over the colours, black under it and the brightest over it", () => {
    expect([levelShare(DISPLAY_DB.lo), levelShare(DISPLAY_DB.hi), levelShare(-200), levelShare(0)]).toEqual([0, 1, 0, 1]);
    expect(levelShare((DISPLAY_DB.lo + DISPLAY_DB.hi) / 2)).toBeCloseTo(0.5, 9);
  });
});

describe("the time axis", () => {
  it("scrolls whole pixels that add up to the width over the picture's frames", () => {
    for (const width of [1, 179, 1000, 1872, 3333]) {
      let sum = 0;
      for (let n = 0; n < SCROLL_FRAMES; n++) {
        const by = scrollShift(n + 7, width);
        expect([Math.floor(width / SCROLL_FRAMES), Math.ceil(width / SCROLL_FRAMES)]).toContain(by);
        sum += by;
      }
      expect(sum).toBe(width);
    }
    expect(scrollShift(3, 0)).toBe(0);
  });

  it("writes each step's sound above its column of the grid", () => {
    const width = 1500;
    for (const steps of [16, 32]) {
      for (let s = 0; s < steps; s++) {
        const beats = steps * 0.25;
        // The grid's cell s starts at s / steps of its width; the sweep at the step's first beat writes there.
        expect(sweepX(spanPhase(s * 0.25 + 1e-9, beats), width)).toBe(Math.floor((s / steps) * width));
        // Its last instant writes no further right than the column the next cell starts on.
        expect(sweepX(spanPhase(s * 0.25 + 0.2499, beats), width)).toBeLessThanOrEqual(Math.floor(((s + 1) / steps) * width));
      }
    }
  });

  it("paints every column after the last frame's up to this one's, wrapping at the pattern's end", () => {
    expect(sweepSpans(null, 40, 100)).toEqual([{ x0: 40, x1: 41 }]);
    expect(sweepSpans(40, 40, 100)).toEqual([{ x0: 40, x1: 41 }]);
    expect(sweepSpans(40, 47, 100)).toEqual([{ x0: 41, x1: 48 }]);
    expect(sweepSpans(95, 3, 100)).toEqual([
      { x0: 96, x1: 100 },
      { x0: 0, x1: 4 },
    ]);
    // A seek or a stall: one column, not a smear across the picture.
    expect(sweepSpans(10, 60, 100)).toEqual([{ x0: 60, x1: 61 }]);
  });

  it("leaves no column unpainted over a pass of the pattern at 30 frames a second", () => {
    const width = 1873;
    const beats = 4;
    const perFrame = 124 / 60 / 30;
    const seen = new Array<number>(width).fill(0);
    let last: number | null = null;
    // A pass and one frame more, after a pass that sets the sweep going.
    for (let ppq = 0.001; ppq < 2 * beats + perFrame; ppq += perFrame) {
      const x = sweepX(spanPhase(ppq, beats), width);
      if (ppq >= beats) for (const c of columns(sweepSpans(last, x, width))) seen[c]!++;
      last = x;
    }
    expect(seen.filter((n) => n === 0)).toEqual([]);
    expect(Math.max(...seen)).toBeLessThanOrEqual(2);
  });
});

describe("the in/out strip", () => {
  it("draws nothing for silence, a row for the faintest sound, and keeps the body inside the peak and the peak inside the half", () => {
    expect(halfEnvelope(0, 0, 24)).toEqual({ peak: 0, rms: 0 });
    expect(halfEnvelope(0.001, 0.001, 24)).toEqual({ peak: 1, rms: 0 });
    const full = halfEnvelope(1, 1, 24);
    expect(full.peak).toBe(Math.round(24 * 0.92));
    expect(full.rms).toBe(full.peak);
    expect(halfEnvelope(0.5, 0.9, 24).rms).toBeLessThanOrEqual(halfEnvelope(0.5, 0.9, 24).peak);
    expect(halfEnvelope(2, -1, 10)).toEqual({ peak: 9, rms: 0 });
  });
});

describe("the canvases", () => {
  it("snap the CSS box down to whole device pixels at any dpr", () => {
    expect(deviceSize(512, 56, 2)).toEqual({ width: 1024, height: 112, dpr: 2 });
    expect(deviceSize(511.75, 56, 2)).toEqual({ width: 1023, height: 112, dpr: 2 });
    expect(deviceSize(300, 57, 1.5)).toEqual({ width: 450, height: 85, dpr: 1.5 });
    expect(deviceSize(100 / 3, 10, 3)).toEqual({ width: 100, height: 30, dpr: 3 });
  });

  it("take the browser's device-pixel box when it agrees with the dpr, and not when it was measured at another scale", () => {
    expect(deviceSize(511.75, 56, 2, { width: 1024, height: 112 })).toEqual({ width: 1024, height: 112, dpr: 2 });
    expect(deviceSize(430.59375, 56, 2, { width: 431, height: 56 })).toEqual({ width: 861, height: 112, dpr: 2 });
  });

  it("put the strip's beats and stronger bars on whole pixels, the edges left out", () => {
    expect(beatLines(8, 320)).toEqual([
      { x: 40, kind: "beat" },
      { x: 80, kind: "beat" },
      { x: 120, kind: "beat" },
      { x: 160, kind: "bar" },
      { x: 200, kind: "beat" },
      { x: 240, kind: "beat" },
      { x: 280, kind: "beat" },
    ]);
    expect(beatLines(2, 301)).toEqual([{ x: 151, kind: "beat" }]);
    expect(beatLines(1, 300)).toEqual([]);
  });
});
