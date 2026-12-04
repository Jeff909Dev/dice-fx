import type { TransportTick } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { createTransportClock, createTransportReadout, MAX_EXTRAPOLATION_MS, predict, spanPhase, type TransportReading } from "./clock";

const tick = (ppq: number, playing: boolean, source: TransportTick["source"] = "internal"): TransportTick => ({
  ppq,
  bpm: 120,
  playing,
  source,
});

describe("transport clock", () => {
  it("interpolates between ticks at the tick's tempo while playing", () => {
    const sync = { value: 8, perMs: 120 / 60_000, playing: true, at: 1000 };
    expect(predict(sync, 1000)).toBe(8);
    expect(predict(sync, 1100)).toBeCloseTo(8.2, 10);
  });

  it("holds the position while stopped", () => {
    expect(predict({ value: 3, perMs: 120 / 60_000, playing: false, at: 0 }, 5000)).toBe(3);
  });

  it("stops extrapolating when ticks stop arriving", () => {
    const sync = { value: 0, perMs: 120 / 60_000, playing: true, at: 0 };
    expect(predict(sync, 10_000)).toBeCloseTo((MAX_EXTRAPOLATION_MS / 60000) * 120, 10);
  });

  it("never steps the playhead back for a jitter-sized correction, but follows a real jump", () => {
    const clock = createTransportClock();
    clock.update(tick(4, true, "host"), 0);
    expect(clock.at(100)).toBeCloseTo(4.2, 10);
    // The next tick lands slightly behind what was already drawn.
    clock.update(tick(4.18, true, "host"), 100);
    expect(clock.at(100)).toBeCloseTo(4.2, 10);
    expect(clock.at(133)).toBeCloseTo(4.18 + 0.066, 10);
    // The host loops back to bar 1: follow it.
    clock.update(tick(0, true, "host"), 140);
    expect(clock.at(140)).toBe(0);
  });

  it("notifies subscribers when playing flips or a stopped transport seeks, not on every tick", () => {
    const clock = createTransportClock();
    let calls = 0;
    clock.subscribe(() => calls++);
    clock.update(tick(0, false), 0);
    clock.update(tick(0, true), 33);
    clock.update(tick(0.1, true), 66);
    clock.update(tick(0.2, false), 99);
    expect(calls).toBe(2);
    clock.update(tick(0.2, false), 132);
    expect(calls).toBe(2);
    clock.update(tick(16, false, "host"), 165);
    expect(calls).toBe(3);
  });

  it("maps ppq onto a span anchored to ppq 0", () => {
    expect(spanPhase(0, 16)).toBe(0);
    expect(spanPhase(8, 4)).toBe(0);
    expect(spanPhase(6, 4)).toBe(0.5);
    expect(spanPhase(17, 16)).toBeCloseTo(1 / 16, 10);
    expect(spanPhase(-1, 4)).toBe(0.75);
  });
});

describe("transport readout", () => {
  // EngineState.transport goes out only when something else changes the state, so it can lag the tick.
  const STOPPED: TransportReading = { source: "internal", bpm: 120, playing: false };

  it("says it plays when the tick plays and the state still says stopped", () => {
    const readout = createTransportReadout();
    readout.update(tick(2, true));
    expect(readout.read(STOPPED)).toEqual({ source: "internal", bpm: 120, playing: true });
  });

  it("takes the BPM and the clock source from the tick too, and the state's only until the first tick", () => {
    const readout = createTransportReadout();
    expect(readout.read(STOPPED)).toBe(STOPPED);
    readout.update({ ppq: 0, bpm: 126.5, playing: false, source: "host" });
    expect(readout.read(STOPPED)).toEqual({ source: "host", bpm: 126.5, playing: false });
  });

  it("tells the header when the play state, the BPM or the source changes, and gives the same reading in between", () => {
    const readout = createTransportReadout();
    let calls = 0;
    readout.subscribe(() => calls++);
    readout.update(tick(0, false));
    const first = readout.read(STOPPED);
    // A seek or a playing position is the playheads', not the header's. React needs the same object back.
    readout.update(tick(4, false));
    expect(readout.read(STOPPED)).toBe(first);
    expect(calls).toBe(1);
    readout.update(tick(4, true));
    readout.update({ ...tick(4.1, true), bpm: 128 });
    readout.update({ ...tick(4.2, true, "host"), bpm: 128 });
    expect(calls).toBe(4);
  });
});
