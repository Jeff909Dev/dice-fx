import {
  DELAY_TIMES,
  PARAMS,
  SINGLE_FX_KINDS,
  SPECTRUM_BANDS,
  SPECTRUM_DB,
  STEP_FX_KINDS,
  type EngineState,
  type ParamId,
  type SingleFxKind,
  type SpectrumFrame,
  type StepFxKind,
  type TransportTick,
} from "@shared/contract";
import { spectrumEdges } from "@shared/spectrum";
import { diceStepFx, paintStep } from "@shared/step-fx";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCommand, createMockEngine, DEFAULT_MOCK, freshState, mockOptionsFromSearch } from "./index";
import { createMockAnalyser } from "./spectrum";

const ok = (state: EngineState, cmd: Parameters<typeof applyCommand>[1]) => {
  const r = applyCommand(state, cmd);
  if ("error" in r) throw new Error(r.error);
  return r.state;
};

describe("mock engine: commands", () => {
  it("param.set changes the parameter and marks the preset modified until the chain matches it again", () => {
    let s = ok(freshState(), { type: "param.set", id: "drive.amount", value: 0.4 });
    expect(s.single.drive.amount).toBe(0.4);
    expect(s.preset).toEqual({ name: "INIT", modified: true });
    s = ok(s, { type: "param.set", id: "drive.amount", value: 0 });
    expect(s.preset.modified).toBe(false);
    expect(ok(s, { type: "param.set", id: "mode", value: 1 }).mode).toBe("step");
    expect(ok(s, { type: "param.set", id: "step.echo.option", value: 1 }).step.rows.echo.option).toBe(1);
  });

  it("step.setGrid sets the grid normalized and keeps each row's parameters; step.dice deals diceStepFx on the grid", () => {
    let s = ok(freshState(), { type: "param.set", id: "step.filter.amount", value: 0.9 });
    s = ok(s, { type: "step.setGrid", grid: { steps: 16, rate: "1/16", rows: { repeat: [3, 3, 99], reverse: [3], tape: [], gate: [0], filter: [1], crush: [], echo: [], verb: [] } } });
    // Reverse comes before repeat: step 3 is reverse's, and 99 is past the grid.
    expect(s.step.rows.reverse.steps).toEqual([3]);
    expect(s.step.rows.repeat.steps).toEqual([]);
    expect(s.step.rows.filter.amount).toBe(0.9);
    const dealt = ok(s, { type: "step.dice", seed: 7, density: 0.5, group: "vocal" });
    expect(dealt.step).toEqual(diceStepFx(7, 0.5, s.step, "vocal"));
  });

  it("rejects what the engine rejects", () => {
    expect(applyCommand(freshState(), { type: "preset.load", name: "NOPE" })).toEqual({ error: "Unknown preset NOPE" });
    expect(applyCommand(freshState(), { type: "step.dice", seed: 1.5, density: 0.5, group: "drums" })).toEqual({ error: "step.dice needs a whole seed (0..2^32-1) and a density" });
    expect(applyCommand(freshState(), { type: "step.dice", seed: 1, density: 0.5, group: "strings" as never })).toEqual({ error: "Unknown group strings" });
    expect(applyCommand(freshState(), { type: "param.gesture", id: "nope" as never, begin: true })).toEqual({ error: "Unknown parameter nope" });
  });

  it("clamps the internal tempo to 40..240 and plays and stops the internal clock", () => {
    expect(ok(freshState(), { type: "transport.setBpm", bpm: 500 }).internalBpm).toBe(240);
    expect(ok(freshState(), { type: "transport.setPlaying", playing: true }).transport.playing).toBe(true);
  });

  it("reads its options from the URL", () => {
    expect(mockOptionsFromSearch("?mode=step&preset=LO-FI&play=1&bpm=128&bypass=1&dice=7")).toEqual({
      ...DEFAULT_MOCK,
      mode: "step",
      preset: "LO-FI",
      play: true,
      bpm: 128,
      bypass: true,
      dice: 7,
    });
    expect(mockOptionsFromSearch("?mode=chain&bpm=999&dice=x")).toEqual(DEFAULT_MOCK);
    expect(mockOptionsFromSearch("?set=drive.amount:0.8,filter.a:-1,broken,pan.b:x").set).toEqual([
      { id: "drive.amount", value: 0.8 },
      { id: "filter.a", value: -1 },
    ]);
  });
});

describe("mock engine: events", () => {
  afterEach(() => vi.useRealTimers());

  it("sends a transport tick and a spectrum frame 30 times a second, the clock moving while it plays", () => {
    vi.useFakeTimers();
    const engine = createMockEngine({ ...DEFAULT_MOCK, play: true, bpm: 120 });
    const ticks: TransportTick[] = [];
    const frames: SpectrumFrame[] = [];
    engine.on("transport", (t) => ticks.push(t));
    engine.on("spectrum", (f) => frames.push(f));
    vi.advanceTimersByTime(1000);
    engine.dispose();
    expect(ticks.length).toBeGreaterThanOrEqual(29);
    expect(frames.length).toBe(ticks.length);
    expect(ticks.at(-1)?.ppq).toBeGreaterThan(1.5);
    expect(ticks.every((t) => t.source === "internal" && t.bpm === 120)).toBe(true);
    for (const f of frames)
      for (const side of [f.input, f.output]) {
        expect(side.bands).toHaveLength(SPECTRUM_BANDS);
        expect(side.bands.every((b) => Number.isInteger(b) && b >= SPECTRUM_DB.floor && b <= SPECTRUM_DB.ceil)).toBe(true);
      }
  });

  it("puts each frame's ppq on it, the position its picture belongs to", () => {
    vi.useFakeTimers();
    const engine = createMockEngine({ ...DEFAULT_MOCK, play: true });
    const pairs: [number, number | undefined][] = [];
    let ppq = 0;
    engine.on("transport", (t) => (ppq = t.ppq));
    engine.on("spectrum", (f) => pairs.push([ppq, f.ppq]));
    vi.advanceTimersByTime(300);
    engine.dispose();
    expect(pairs.length).toBeGreaterThan(5);
    expect(pairs.every(([tick, frame]) => tick === frame)).toBe(true);
  });
});

/** One bar of frames at 124 BPM and 30 frames a second, from a fresh analyser. */
function bar(state: EngineState): SpectrumFrame[] {
  const analyser = createMockAnalyser();
  const perFrame = 124 / 60 / 30;
  return Array.from({ length: 58 }, (_, n) => analyser.frame(state, 4 + n * perFrame, true, 1 / 30));
}
const set = (state: EngineState, values: Partial<Record<ParamId, number>>) =>
  Object.entries(values).reduce((s, [id, value]) => ok(s, { type: "param.set", id: id as ParamId, value: value! }), state);
/** How far apart two bars of output are, in dB summed over every band and frame. */
const distance = (a: SpectrumFrame[], b: SpectrumFrame[]) => a.reduce((d, f, n) => d + f.output.bands.reduce((e, x, k) => e + Math.abs(x - b[n]!.output.bands[k]!), 0), 0);
const EDGES = spectrumEdges();
/** A bar's output power above `hz` and below it, in dB. */
const energy = (frames: SpectrumFrame[], side: "input" | "output", from: number, to: number) => {
  const p = frames.reduce((a, f) => a + f[side].bands.reduce((e, db, k) => (EDGES[k]! >= from && EDGES[k + 1]! <= to ? e + 10 ** (db / 10) : e), 0), 0);
  return 10 * Math.log10(p);
};

/** A bar's output side over its mid between `from` and `to` Hz, in dB of power summed over its frames. */
const sideOver = (frames: SpectrumFrame[], from = 200, to = 12000) => {
  const sum = (pick: (f: SpectrumFrame) => number[]) =>
    frames.reduce((a, f) => a + pick(f).reduce((e, db, k) => (EDGES[k]! >= from && EDGES[k + 1]! <= to ? e + 10 ** (db / 10) : e), 0), 0);
  return 10 * Math.log10(sum((f) => f.output.side ?? []) / sum((f) => f.output.bands));
};
/** A bar's distance counts the side too, where PAN and WIDTH show. */
const sideDistance = (a: SpectrumFrame[], b: SpectrumFrame[]) =>
  a.reduce((d, f, n) => d + (f.output.side ?? []).reduce((e, x, k) => e + Math.abs(x - (b[n]!.output.side ?? [])[k]!), 0), 0);

/** Each kind turned up enough that its modifiers have something to change. */
const WORKING: Record<SingleFxKind, number> = { pitch: 7, drive: 0.7, crush: 0.6, filter: -0.5, punch: 0.8, pan: 0.6, delay: 0.5, verb: 0.5 };

describe("mock engine: the spectrogram", () => {
  it("draws the output as the input under BYPASS and with the chain at rest", () => {
    for (const frame of bar(set(freshState(), { bypass: 1, "drive.amount": 1 }))) expect(frame.output.bands).toEqual(frame.input.bands);
    for (const frame of bar(freshState())) expect(frame.output.bands).toEqual(frame.input.bands);
  });

  it("moves the picture with every knob and modifier of the chain, and with each kind's on", () => {
    for (const kind of SINGLE_FX_KINDS) {
      const base = set(freshState(), { [`${kind}.amount`]: WORKING[kind] });
      const ids = PARAMS.map((p) => p.id).filter((id) => id.startsWith(`${kind}.`) && id !== `${kind}.amount`);
      for (const id of ids) {
        const spec = PARAMS.find((p) => p.id === id)!;
        const moved = spec.type === "float" ? (spec.default === spec.max ? spec.min + (spec.max - spec.min) * 0.3 : spec.max) : 0;
        const [a, b] = [bar(base), bar(set(base, { [id]: moved }))];
        expect(distance(a, b) + sideDistance(a, b), id).toBeGreaterThan(200);
      }
      expect(distance(bar(freshState()), bar(base)), `${kind}.amount`).toBeGreaterThan(200);
    }
  });

  it("gives the output a side where PAN and WIDTH show: WIDTH scales it, a hard pan lifts it to the mid, AUTO sweeps it, and the mono parts have none", () => {
    const wide = sideOver(bar(set(freshState(), { "pan.a": 2 }))), as = sideOver(bar(freshState())), narrow = bar(set(freshState(), { "pan.a": 0 }));
    expect(wide).toBeCloseTo(as + 6, 0);
    for (const f of narrow) expect(Math.max(...f.output.side!)).toBe(SPECTRUM_DB.floor);
    // The kick and the bass are mono: under 120 Hz the loop's side is only the wide parts' far tails until a pan moves it.
    expect(sideOver(bar(freshState()), 30, 120)).toBeLessThan(-30);
    expect(sideOver(bar(set(freshState(), { "pan.amount": -1 })), 30, 120)).toBeGreaterThan(-1);
    const swept = bar(set(freshState(), { "pan.b": 1 })).map((f) => sideOver([f], 30, 120));
    expect(Math.max(...swept) - Math.min(...swept)).toBeGreaterThan(20);
    // Every frame carries the side of both its sides.
    for (const f of bar(freshState())) expect([f.input.side?.length, f.output.side?.length]).toEqual([SPECTRUM_BANDS, SPECTRUM_BANDS]);
  });

  it("shows each effect doing what it does: the filter cuts, drive and crush add highs, pitch moves up, a pan dips the mono sum", () => {
    const lp = bar(set(freshState(), { "filter.amount": -0.6 }));
    expect(energy(lp, "output", 4000, 20000)).toBeLessThan(energy(lp, "input", 4000, 20000) - 20);
    const hp = bar(set(freshState(), { "filter.amount": 0.6 }));
    expect(energy(hp, "output", 30, 150)).toBeLessThan(energy(hp, "input", 30, 150) - 20);
    const driven = bar(set(freshState(), { "drive.amount": 1 }));
    expect(energy(driven, "output", 1000, 6000)).toBeGreaterThan(energy(driven, "input", 1000, 6000) + 2);
    const crushed = bar(set(freshState(), { "crush.amount": 0.8, "crush.a": 1 }));
    expect(energy(crushed, "output", 3000, 8000)).toBeGreaterThan(energy(crushed, "input", 3000, 8000) + 3);
    const up = bar(set(freshState(), { "pitch.amount": 12 }));
    expect(energy(up, "output", 30, 70)).toBeLessThan(energy(up, "input", 30, 70) - 10);
    const panned = bar(set(freshState(), { "pan.amount": 1 }));
    expect(energy(panned, "output", 30, 20000)).toBeCloseTo(energy(panned, "input", 30, 20000) - 6, 0);
  });

  it("repeats what DELAY sends a TIME later at the tempo: one frame thrown in comes back once", () => {
    const fps = 30;
    for (const [time, bpm] of [
      [3, 124],
      [6, 124],
      [1, 90],
    ] as const) {
      const analyser = createMockAnalyser();
      const throwOnce = (n: number) => set(freshState(), { "delay.amount": n === 0 ? 1 : 0, "delay.a": time, "delay.b": 0 });
      const frames = Array.from({ length: 50 }, (_, n) => {
        const state = throwOnce(n);
        return analyser.frame({ ...state, transport: { ...state.transport, bpm } }, 4 + (n * bpm) / 60 / fps, true, 1 / fps);
      });
      const echoed = frames.flatMap((f, n) => (f.output.bands.some((db, k) => db !== f.input.bands[k]) ? [n] : []));
      const seconds = (DELAY_TIMES[time].beats * 60) / bpm;
      expect(echoed, `TIME ${DELAY_TIMES[time].label} at ${bpm}`).toHaveLength(1);
      expect(Math.abs(echoed[0]! / fps - seconds)).toBeLessThanOrEqual(1 / fps);
    }
  });

  it("lets DELAY's echoes ring on after its knob drops, darker each repeat, and forgets them when it turns off", () => {
    const analyser = createMockAnalyser();
    const thrown = set(freshState(), { "delay.amount": 1, "delay.b": 0.8 });
    const dropped = set(thrown, { "delay.amount": 0 });
    const off = set(dropped, { "delay.on": 0 });
    const perFrame = 124 / 60 / 30;
    const frames = Array.from({ length: 90 }, (_, n) => analyser.frame(n < 8 ? thrown : n < 70 ? dropped : off, 4 + n * perFrame, true, 1 / 30));
    // The throw's echoes come back for seconds after the knob dropped.
    const ringing = frames.slice(8, 70);
    expect(energy(ringing, "output", 30, 20000)).toBeGreaterThan(energy(ringing, "input", 30, 20000) + 0.5);
    // The highs fade faster than the lows: each repeat passes the one-pole once more.
    const late = frames.slice(40, 70);
    const over = (from: number, to: number) => energy(late, "output", from, to) - energy(late, "input", from, to);
    expect(over(100, 1000)).toBeGreaterThan(over(6000, 16000) + 0.3);
    for (const f of frames.slice(70)) expect(f.output.bands).toEqual(f.input.bands);
  });

  it("plays each STEP row on its painted steps while the transport plays, and the input as it is while it stops", () => {
    const steps = [4, 5, 6, 7];
    for (const kind of STEP_FX_KINDS) {
      const state = set(freshState(), { mode: 1 });
      const painted: EngineState = { ...state, step: steps.reduce((fx, s) => paintStep(fx, kind as StepFxKind, s, true), state.step) };
      const off = set(painted, { [`step.${kind}.on`]: 0 });
      expect(distance(bar(painted), bar(off)), kind).toBeGreaterThan(100);
      const stopped = createMockAnalyser().frame({ ...painted, standalone: false }, 1.1, false, 1 / 30);
      expect(stopped.output.bands, `${kind} stopped`).toEqual(stopped.input.bands);
    }
    const gated = set(freshState(), { mode: 1 });
    const frames = bar({ ...gated, step: paintStep(gated.step, "gate", 2, true) });
    // Step 2 of a 16th grid is beat 0.5 to 0.75 of each bar: frames 7 to 10 of this one.
    for (const f of frames.slice(8, 10)) expect(Math.max(...f.output.bands)).toBe(SPECTRUM_DB.floor);
  });
});
