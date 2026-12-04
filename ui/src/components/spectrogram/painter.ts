/**
 * Paints the spectrogram and the in/out strip, one frame at a time, onto canvases sized to whole
 * device pixels. A frame paints only its new columns: a scroll moves the picture with one
 * drawImage and writes the newest columns with one putImageData; the sweep writes the columns the
 * pattern moved over. WebKit's canvas is slow with many small fills or paths (docs/
 * implementation-notes.md), so the spectrogram is pixels and the strip a handful of fillRects a frame.
 */

import { SPECTRUM_BANDS, type SpectrumFrame, type SpectrumSide } from "@shared/contract";
import { levelDb } from "@shared/meter";
import { DISPLAY_BG, SIDE_TONES } from "../../theme/tones";
import { meterFraction } from "../../transport/meter";
import { dbIndex, DB_STEPS, halfEnvelope, rowBands, scrollShift, sweepSpans, type GridLine, type RowMap, type Span } from "./geometry";
import { dbTable, ghostTable, ghostWeights, INPUT_STOPS, OUTPUT_STOPS, STEREO_STOPS, stereoIndex, stereoWeights } from "./palette";

/** The strip's lines and its centre waveform greys. */
const STRIP_GREYS = { beat: "#17171b", bar: "#26262b", centre: "#1f1f23" } as const;

/** How the picture shows the input against the output. */
export type Compare = "ghost" | "split";

/** Where a frame goes: the newest columns at the right edge, or the columns the sweep reached, ending at `x`. */
export type Advance = { kind: "scroll"; line: GridLine["kind"] | null } | { kind: "sweep"; x: number };

/** The slice of CanvasRenderingContext2D the painter uses. */
export type PaintCtx = Pick<CanvasRenderingContext2D, "fillRect" | "drawImage" | "putImageData" | "createImageData"> & {
  canvas: { width: number; height: number };
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  globalCompositeOperation: CanvasRenderingContext2D["globalCompositeOperation"];
};

/** How the spectrogram's rows read the bands: the ghost over the whole height, or the input above the output. */
export type View =
  | { compare: "ghost"; height: number; rows: RowMap; table: Uint8ClampedArray }
  | { compare: "split"; height: number; top: { rows: RowMap; table: Uint8ClampedArray }; bottom: { rows: RowMap; table: Uint8ClampedArray; y: number } };

/** The rows between the split's halves, in device pixels: the display's black. */
export const SPLIT_GAP = 2;

// Colours depend only on dB. A resize changes the row map, but uses the same palette.
const GHOST = ghostTable();
const INPUT = dbTable(INPUT_STOPS);
const OUTPUT = dbTable(OUTPUT_STOPS);

export function makeView(compare: Compare, height: number): View {
  if (compare === "ghost") return { compare, height, rows: rowBands(height), table: GHOST };
  const topHeight = Math.floor((height - SPLIT_GAP) / 2);
  const bottomHeight = height - SPLIT_GAP - topHeight;
  return {
    compare,
    height,
    top: { rows: rowBands(topHeight), table: INPUT },
    bottom: { rows: rowBands(bottomHeight), table: OUTPUT, y: topHeight + SPLIT_GAP },
  };
}

const BG = [10, 10, 12, 255] as const;
const STEREO = dbTable(STEREO_STOPS);
const STEREO_WEIGHTS = stereoWeights();
const GHOST_WEIGHTS = ghostWeights();
const NO_GHOST = new Float32Array(DB_STEPS * DB_STEPS);

const level = (bands: Float32Array, rows: RowMap, y: number) => {
  const lo = bands[rows.lo[y]!]!;
  return lo + (bands[rows.hi[y]!]! - lo) * rows.t[y]!;
};

/**
 * One column of pixels at `col` of an RGBA buffer `stride` pixels wide: the output's and the
 * input's band levels (dB) read through the view's rows and tables, and where the output's side
 * (`side`, null when the frame has none) rises toward its mid, the stereo tone over the output's
 * share of the pixel (never over the input's ghost).
 */
export function fillColumn(buf: Uint8ClampedArray, stride: number, col: number, view: View, out: Float32Array, input: Float32Array, side: Float32Array | null = null) {
  const write = (y: number, table: Uint8ClampedArray, cell: number, ghosts: Float32Array, rows: RowMap, ry: number) => {
    const p = (y * stride + col) * 4;
    const at = cell * 4;
    let r = table[at]!;
    let g = table[at + 1]!;
    let b = table[at + 2]!;
    if (side) {
      const mid = level(out, rows, ry);
      const w = STEREO_WEIGHTS[stereoIndex(level(side, rows, ry), mid)]! * (1 - ghosts[cell]!);
      if (w > 0) {
        const s = dbIndex(mid) * 4;
        r += (STEREO[s]! - r) * w;
        g += (STEREO[s + 1]! - g) * w;
        b += (STEREO[s + 2]! - b) * w;
      }
    }
    buf[p] = r;
    buf[p + 1] = g;
    buf[p + 2] = b;
    buf[p + 3] = 255;
  };
  if (view.compare === "ghost") {
    for (let y = 0; y < view.height; y++) write(y, view.table, dbIndex(level(out, view.rows, y)) * DB_STEPS + dbIndex(level(input, view.rows, y)), GHOST_WEIGHTS, view.rows, y);
    return;
  }
  const { top, bottom } = view;
  const topHeight = top.rows.t.length;
  for (let y = 0; y < topHeight; y++) {
    const p = (y * stride + col) * 4;
    const at = dbIndex(level(input, top.rows, y)) * 4;
    buf[p] = top.table[at]!;
    buf[p + 1] = top.table[at + 1]!;
    buf[p + 2] = top.table[at + 2]!;
    buf[p + 3] = 255;
  }
  for (let y = topHeight; y < bottom.y; y++) buf.set(BG, (y * stride + col) * 4);
  for (let y = 0; y < bottom.rows.t.length; y++) write(bottom.y + y, bottom.table, dbIndex(level(out, bottom.rows, y)), NO_GHOST, bottom.rows, y);
}

/** The widest run of columns one putImageData writes; a wider span takes several. */
const CHUNK = 64;

export type Painter = {
  frame(frame: SpectrumFrame, advance: Advance): void;
  /** The beat and bar lines the strip draws while the sweep runs. */
  setGrid(lines: readonly GridLine[]): void;
};

/** The strip's two halves: the input above the centre line, the output below. */
const share = (amplitude: number) => meterFraction(levelDb(amplitude));
const peakOf = (side: SpectrumSide) => Math.max(-side.min, side.max);

export function createPainter(spec: PaintCtx, strip: PaintCtx, compare: Compare): Painter {
  const width = spec.canvas.width;
  const view = makeView(compare, spec.canvas.height);
  const image = spec.createImageData(CHUNK, Math.max(1, view.height));
  const out = new Float32Array(SPECTRUM_BANDS);
  const input = new Float32Array(SPECTRUM_BANDS);
  const side = new Float32Array(SPECTRUM_BANDS);
  let last: SpectrumFrame | null = null;
  let lastX: number | null = null;
  let scrolled = 0;
  let grid: readonly GridLine[] = [];

  /** Spectrogram columns for `spans`, the levels moving from the last frame to this one across them. */
  const paintSpectrum = (spans: readonly Span[], from: SpectrumFrame, to: SpectrumFrame) => {
    const total = spans.reduce((n, s) => n + s.x1 - s.x0, 0);
    const sides = from.output.side && to.output.side ? ([from.output.side, to.output.side] as const) : null;
    let done = 0;
    for (const span of spans) {
      for (let x0 = span.x0; x0 < span.x1; x0 += CHUNK) {
        const w = Math.min(CHUNK, span.x1 - x0);
        for (let c = 0; c < w; c++) {
          const t = (done + c + 1) / total;
          for (let k = 0; k < SPECTRUM_BANDS; k++) {
            const o0 = from.output.bands[k]!;
            const i0 = from.input.bands[k]!;
            out[k] = o0 + (to.output.bands[k]! - o0) * t;
            input[k] = i0 + (to.input.bands[k]! - i0) * t;
            if (sides) side[k] = sides[0][k]! + (sides[1][k]! - sides[0][k]!) * t;
          }
          fillColumn(image.data, CHUNK, c, view, out, input, sides ? side : null);
        }
        spec.putImageData(image, x0, 0, 0, 0, w, view.height);
        done += w;
      }
    }
  };

  /** Strip columns for `spans`: grid lines, then the input's half and the output's, this frame's levels. */
  const paintStrip = (spans: readonly Span[], to: SpectrumFrame, lines: readonly GridLine[]) => {
    const h = strip.canvas.height;
    const centre = Math.floor(h / 2);
    const inHalf = halfEnvelope(share(peakOf(to.input)), share(to.input.rms), centre);
    const outHalf = halfEnvelope(share(peakOf(to.output)), share(to.output.rms), h - centre - 1);
    for (const { x0, x1 } of spans) {
      const w = x1 - x0;
      strip.fillStyle = DISPLAY_BG;
      strip.fillRect(x0, 0, w, h);
      for (const line of lines) {
        if (line.x < x0 || line.x >= x1) continue;
        strip.fillStyle = STRIP_GREYS[line.kind];
        strip.fillRect(line.x, 0, 1, h);
      }
      strip.fillStyle = STRIP_GREYS.centre;
      strip.fillRect(x0, centre, w, 1);
      strip.fillStyle = SIDE_TONES.input.peak;
      strip.fillRect(x0, centre - inHalf.peak, w, inHalf.peak);
      strip.fillStyle = SIDE_TONES.input.rms;
      strip.fillRect(x0, centre - inHalf.rms, w, inHalf.rms);
      strip.fillStyle = SIDE_TONES.output.peak;
      strip.fillRect(x0, centre + 1, w, outHalf.peak);
      strip.fillStyle = SIDE_TONES.output.rms;
      strip.fillRect(x0, centre + 1, w, outHalf.rms);
    }
  };

  const shift = (ctx: PaintCtx, by: number) => {
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(ctx.canvas as CanvasImageSource, -by, 0);
    ctx.globalCompositeOperation = "source-over";
  };

  return {
    frame(frame, advance) {
      if (width <= 0 || view.height <= 0) return;
      const from = last ?? frame;
      let spans: Span[];
      let lines: readonly GridLine[];
      if (advance.kind === "scroll") {
        const by = scrollShift(scrolled++, width);
        if (by <= 0) return;
        shift(spec, by);
        shift(strip, by);
        spans = [{ x0: width - by, x1: width }];
        lines = advance.line ? [{ x: width - by, kind: advance.line }] : [];
        lastX = null;
      } else {
        spans = sweepSpans(lastX, advance.x, width);
        lines = grid;
        lastX = advance.x;
      }
      paintSpectrum(spans, from, frame);
      paintStrip(spans, frame, lines);
      last = frame;
    },
    setGrid(lines) {
      grid = lines;
    },
  };
}
