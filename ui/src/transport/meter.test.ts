import { LEVEL_FLOOR_DB } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { createLevelFeed, METER_HOLD_MS, METER_HOT_DB, METER_RELEASE_MS, meterFraction, meterStep, SILENT_METER, type Levels } from "./meter";

describe("meter scale", () => {
  it("draws nothing at the floor and all of it from 0 dBFS, as IEC 60268-18 deflects between: -20 to 0 dB take half the bar", () => {
    expect(meterFraction(LEVEL_FLOOR_DB)).toBe(0);
    expect(meterFraction(-90)).toBe(0);
    expect(meterFraction(0)).toBe(1);
    expect(meterFraction(6)).toBe(1);
    expect(meterFraction(-20)).toBeCloseTo(47.5 / 97.5);
    expect(meterFraction(-40)).toBeCloseTo(12.5 / 97.5);
    expect(meterFraction(METER_HOT_DB)).toBeCloseTo(90 / 97.5);
    for (let db = LEVEL_FLOOR_DB; db < 0; db += 0.5) expect(meterFraction(db + 0.5)).toBeGreaterThan(meterFraction(db));
  });
});

describe("meter ballistics", () => {
  it("starts silent, rises at once, and falls toward silence with a 300 ms time constant", () => {
    expect(SILENT_METER).toMatchObject({ peak: LEVEL_FLOOR_DB, rms: LEVEL_FLOOR_DB, hold: LEVEL_FLOOR_DB });
    let shown = meterStep(SILENT_METER, { peak: -6, rms: -12 }, 1000);
    expect(shown).toMatchObject({ peak: -6, rms: -12, hold: -6 });
    shown = meterStep(shown, undefined, 1000 + METER_RELEASE_MS);
    expect(shown.peak).toBeCloseTo(LEVEL_FLOOR_DB + 54 * Math.exp(-1));
    expect(shown.rms).toBeCloseTo(LEVEL_FLOOR_DB + 48 * Math.exp(-1));
    shown = meterStep(shown, { peak: -3, rms: -9 }, 1000 + METER_RELEASE_MS + 33);
    expect(shown).toMatchObject({ peak: -3, rms: -9 });
    for (let t = 1400; t < 6000; t += 33) shown = meterStep(shown, undefined, t);
    expect(meterFraction(shown.peak)).toBeLessThan(0.001);
    expect(meterFraction(shown.hold)).toBeLessThan(0.001);
  });

  it("holds the highest peak for a second, then lets the line fall as the bar does; a higher peak takes it at once", () => {
    let shown = meterStep(SILENT_METER, { peak: -2, rms: -10 }, 0);
    for (let t = 33; t < METER_HOLD_MS; t += 33) shown = meterStep(shown, { peak: -20, rms: -26 }, t);
    expect(shown.hold).toBe(-2);
    expect(shown.peak).toBeLessThan(-19);
    shown = meterStep(shown, { peak: -20, rms: -26 }, METER_HOLD_MS + 300);
    expect(shown.hold).toBeLessThan(-2);
    expect(shown.hold).toBeGreaterThan(-20);
    shown = meterStep(shown, { peak: -1, rms: -8 }, METER_HOLD_MS + 333);
    expect(shown.hold).toBe(-1);
  });
});

describe("level feed", () => {
  it("hands every frame's levels, with its time, to each meter until it leaves", () => {
    const feed = createLevelFeed();
    const heard: [Levels, number][] = [];
    const leave = feed.subscribe((levels, now) => heard.push([levels, now]));
    const levels = { input: { peak: -6, rms: -12 }, output: { peak: -3, rms: -9 } };
    const quiet = { input: { peak: -60, rms: -60 }, output: { peak: -60, rms: -60 } };
    feed.update(levels, 10);
    feed.update(quiet, 43);
    leave();
    feed.update(levels, 76);
    expect(heard).toEqual([
      [levels, 10],
      [quiet, 43],
    ]);
  });
});
