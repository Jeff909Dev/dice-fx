import { SPECTRUM_BANDS, SPECTRUM_DB, type SpectrumFrame, type SpectrumSide } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { hslHue, oklabDistance, toHex } from "../../theme/color";
import { DISPLAY_BG, SIDE_TONES } from "../../theme/tones";
import { DB_STEPS, dbIndex, rowBands } from "./geometry";
import { dbTable, ghostTable, INPUT_STOPS, OUTPUT_STOPS, STEREO_STOPS } from "./palette";
import { createPainter, fillColumn, makeView, SPLIT_GAP, type PaintCtx } from "./painter";

const FLOOR = SPECTRUM_DB.floor;
const bands = (at: Record<number, number>) => Float32Array.from({ length: SPECTRUM_BANDS }, (_, k) => at[k] ?? FLOOR);
const pixel = (buf: Uint8ClampedArray, stride: number, x: number, y: number) => {
  const p = (y * stride + x) * 4;
  return toHex({ r: buf[p]!, g: buf[p + 1]!, b: buf[p + 2]! });
};
const entry = (table: Uint8ClampedArray, i: number) => toHex({ r: table[i * 4]!, g: table[i * 4 + 1]!, b: table[i * 4 + 2]! });
/** Is this colour in the amber family the design keeps for the logo and the playhead (audit.mjs's test)? */
const amber = (hex: string) => {
  const { r, g, b } = { r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 };
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  const h = hslHue(hex);
  return h >= 28 && h <= 52 && s >= 0.5 && l >= 0.3 && l <= 0.8;
};

describe("the spectrogram's colours", () => {
  it("start at the display's black, brighten with the level and never touch the amber budget", () => {
    for (const stops of [OUTPUT_STOPS, INPUT_STOPS]) {
      const table = dbTable(stops);
      expect(entry(table, 0)).toBe(DISPLAY_BG);
      const sums = Array.from({ length: DB_STEPS }, (_, i) => table[i * 4]! + table[i * 4 + 1]! + table[i * 4 + 2]!);
      for (let i = 1; i < DB_STEPS; i++) expect(sums[i]).toBeGreaterThanOrEqual(sums[i - 1]!);
      for (let i = 0; i < DB_STEPS; i++) expect(amber(entry(table, i))).toBe(false);
    }
    const ghost = ghostTable();
    for (let i = 0; i < DB_STEPS * DB_STEPS; i += 7) expect(amber(entry(ghost, i))).toBe(false);
  });
});

describe("a column of the ghost compare", () => {
  const height = 3 * SPECTRUM_BANDS;
  const view = makeView("ghost", height);
  const buf = new Uint8ClampedArray(4 * height * 4);
  /** The row on band `band`'s centre: it reads that band alone. */
  const rowOf = (band: number) => height - 1 - Math.floor(((band + 0.5) / SPECTRUM_BANDS) * height);

  it("draws the output in its tone, the input showing through grey-blue where the effect took it away, and black where neither plays", () => {
    // Band 10 plays through unchanged; band 50 was in the input and the effect took it away.
    fillColumn(buf, 4, 1, view, bands({ 10: -12 }), bands({ 10: -12, 50: -12 }));
    const through = pixel(buf, 4, 1, rowOf(10));
    const taken = pixel(buf, 4, 1, rowOf(50));
    expect(through).toBe(entry(dbTable(OUTPUT_STOPS), dbIndex(-12)));
    expect(Math.abs(hslHue(through) - hslHue(SIDE_TONES.output.peak))).toBeLessThan(8);
    expect(Math.abs(hslHue(taken) - hslHue(SIDE_TONES.input.peak))).toBeLessThan(12);
    expect(pixel(buf, 4, 1, rowOf(30))).toBe(DISPLAY_BG);
  });

  it("shows no ghost where the output is as loud as the input or louder", () => {
    fillColumn(buf, 4, 2, view, bands({ 40: -20 }), bands({ 40: -30 }));
    expect(pixel(buf, 4, 2, rowOf(40))).toBe(entry(dbTable(OUTPUT_STOPS), dbIndex(-20)));
  });
});

describe("the stereo tint", () => {
  const height = 3 * SPECTRUM_BANDS;
  const view = makeView("ghost", height);
  const buf = new Uint8ClampedArray(height * 4);
  const rowOf = (band: number) => height - 1 - Math.floor(((band + 0.5) / SPECTRUM_BANDS) * height);
  /** Band 20 plays at -12 dB through the effect; its side at `sideDb`, or no side at all. */
  const at = (sideDb: number | null) => {
    fillColumn(buf, 1, 0, view, bands({ 20: -12 }), bands({ 20: -12 }), sideDb === null ? null : bands({ 20: sideDb }));
    return pixel(buf, 1, 0, rowOf(20));
  };
  /** How far a pixel is from the stereo tone at its level, -12 dB. */
  const toward = (hex: string) => oklabDistance(hex, entry(dbTable(STEREO_STOPS), dbIndex(-12)));

  it("leaves the output as it is without a side, with its side at the floor, or far under its mid (centred, WIDTH 0)", () => {
    const plain = entry(dbTable(OUTPUT_STOPS), dbIndex(-12));
    expect(at(null)).toBe(plain);
    expect(at(FLOOR)).toBe(plain);
    expect(at(-40)).toBe(plain);
  });

  it("turns toward the stereo tone as the side rises toward the mid and past it (WIDTH 2, a hard pan, AUTO's ends)", () => {
    const plain = at(null);
    const some = at(-12 - 9);
    const asMid = at(-12);
    const wider = at(-12 + 6);
    expect(toward(some)).toBeLessThan(toward(plain));
    expect(toward(asMid)).toBeLessThan(toward(some) - 0.02);
    expect(toward(wider)).toBeLessThan(toward(asMid) - 0.02);
    expect(amber(wider)).toBe(false);
  });

  it("never tints the input's ghost: where the effect took the sound away, the grey-blue stays", () => {
    fillColumn(buf, 1, 0, view, bands({ 20: -60 }), bands({ 20: -12 }), bands({ 20: -54 }));
    const ghost = pixel(buf, 1, 0, rowOf(20));
    expect(ghost).toBe(entry(ghostTable(), dbIndex(-60) * DB_STEPS + dbIndex(-12)));
  });

  it("keeps black where nothing plays, whatever the side says", () => {
    fillColumn(buf, 1, 0, view, bands({}), bands({}), bands({ 20: -12 }));
    expect(pixel(buf, 1, 0, rowOf(20))).toBe(DISPLAY_BG);
  });
});

describe("a column of the split compare", () => {
  it("draws the input in the top half and the output in the bottom one, a gap of the display's black between", () => {
    const height = 130;
    const view = makeView("split", height);
    const buf = new Uint8ClampedArray(height * 4);
    fillColumn(buf, 1, 0, view, bands({ 5: -12 }), bands({ 60: -12 }));
    const half = Math.floor((height - SPLIT_GAP) / 2);
    const topRows = rowBands(half);
    const inputRow = [...topRows.lo].findIndex((b, y) => b === 60 && topRows.t[y]! < 0.05);
    expect(pixel(buf, 1, 0, inputRow)).toBe(entry(dbTable(INPUT_STOPS), dbIndex(-12)));
    expect(pixel(buf, 1, 0, half)).toBe(DISPLAY_BG);
    expect(pixel(buf, 1, 0, height - 1 - 5 * ((height - half - SPLIT_GAP) / SPECTRUM_BANDS))).not.toBe(DISPLAY_BG);
  });
});

/** A canvas that counts what each frame asks of it. */
function recorder(width: number, height: number) {
  const calls = { drawImage: 0, putImageData: 0, fillRect: 0, putWidths: [] as number[] };
  const ctx: PaintCtx = {
    canvas: { width, height },
    fillStyle: "#000000",
    globalCompositeOperation: "source-over",
    fillRect: () => void calls.fillRect++,
    drawImage: () => void calls.drawImage++,
    putImageData: (_image: ImageData, _x: number, _y: number, _dx?: number, _dy?: number, w?: number) => {
      calls.putImageData++;
      calls.putWidths.push(w ?? 0);
    },
    createImageData: ((w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: "srgb" })) as PaintCtx["createImageData"],
  };
  return { ctx, calls };
}

const side = (db: number): SpectrumSide => ({ bands: Array(SPECTRUM_BANDS).fill(db), min: -0.4, max: 0.4, rms: 0.2 });
const frame = (db: number): SpectrumFrame => ({ input: side(db), output: side(db) });

describe("the painter", () => {
  it("scrolls each canvas with one drawImage a frame and writes only the newest columns, in a single putImageData", () => {
    const spec = recorder(1800, 600);
    const strip = recorder(1800, 48);
    const painter = createPainter(spec.ctx, strip.ctx, "ghost");
    for (let n = 0; n < 30; n++) painter.frame(frame(-30), { kind: "scroll", line: n % 8 === 0 ? "beat" : null });
    expect(spec.calls.drawImage).toBe(30);
    expect(strip.calls.drawImage).toBe(30);
    expect(spec.calls.putImageData).toBe(30);
    expect(spec.calls.putWidths.every((w) => w === 10)).toBe(true);
    // The strip is a handful of rectangles a frame, never one per pixel.
    expect(strip.calls.fillRect / 30).toBeLessThanOrEqual(8);
  });

  it("sweeps: a frame paints the columns from the last one to its own, and a pass paints the whole width", () => {
    const spec = recorder(1000, 300);
    const strip = recorder(1000, 48);
    const painter = createPainter(spec.ctx, strip.ctx, "ghost");
    painter.frame(frame(-30), { kind: "sweep", x: 0 });
    for (let x = 20; x < 1000; x += 20) painter.frame(frame(-30), { kind: "sweep", x });
    const painted = spec.calls.putWidths.reduce((a, w) => a + w, 0);
    expect(spec.calls.drawImage).toBe(0);
    expect(painted).toBe(981);
    expect(Math.max(...spec.calls.putWidths)).toBeLessThanOrEqual(64);
  });
});
