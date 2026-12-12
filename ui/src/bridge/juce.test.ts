import { SPECTRUM_BANDS, type HostHover } from "@shared/contract";
import { describe, expect, it, vi } from "vitest";
import { freshState } from "./mock";
import { createJuceEngine, onHostHover, parseCommandResult, type JuceBackend } from "./juce";

type Listener = (payload: unknown) => void;

/** A stand-in for window.__JUCE__.backend that records invokes and lets the test answer them. */
function fakeBackend() {
  const listeners = new Map<string, Set<Listener>>();
  const invokes: Array<{ name: string; params: unknown[]; resultId: number }> = [];
  const backend: JuceBackend = {
    addEventListener: (id, fn) => {
      const set = listeners.get(id) ?? new Set();
      set.add(fn);
      listeners.set(id, set);
      return [id, fn];
    },
    removeEventListener: (handle) => {
      const [id, fn] = handle as [string, Listener];
      listeners.get(id)?.delete(fn);
    },
    emitEvent: (id, payload) => {
      if (id === "__juce__invoke") invokes.push(payload as (typeof invokes)[number]);
    },
  };
  const emit = (id: string, payload: unknown) => listeners.get(id)?.forEach((fn) => fn(payload));
  return { backend, invokes, emit, listenerCount: (id: string) => listeners.get(id)?.size ?? 0 };
}

const side = { bands: Array<number>(SPECTRUM_BANDS).fill(-90), min: -0.5, max: 0.5, rms: 0.2 };

describe("JUCE engine", () => {
  it("invokes the dfx_command native function and resolves with the matching completion", async () => {
    const fake = fakeBackend();
    const engine = createJuceEngine({ backend: fake.backend });
    const first = engine.send({ type: "param.set", id: "drive.amount", value: 0.4 });
    const second = engine.send({ type: "preset.load", name: "NOPE" });

    expect(fake.invokes).toEqual([
      { name: "dfx_command", params: [{ type: "param.set", id: "drive.amount", value: 0.4 }], resultId: 0 },
      { name: "dfx_command", params: [{ type: "preset.load", name: "NOPE" }], resultId: 1 },
    ]);

    fake.emit("__juce__complete", { promiseId: 1, result: { ok: false, error: "Unknown preset NOPE" } });
    fake.emit("__juce__complete", { promiseId: 0, result: { ok: true } });
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).resolves.toEqual({ ok: false, error: "Unknown preset NOPE" });
  });

  it("resolves with an error instead of hanging when the engine never answers", async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeBackend();
      const engine = createJuceEngine({ backend: fake.backend });
      const result = engine.send({ type: "ui.ready" });
      vi.advanceTimersByTime(5001);
      await expect(result).resolves.toEqual({ ok: false, error: "The engine did not answer ui.ready" });
      // A late completion for a timed-out call is ignored.
      fake.emit("__juce__complete", { promiseId: 0, result: { ok: true } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a malformed result as an error", () => {
    expect(parseCommandResult(null)).toEqual({ ok: false, error: "The engine sent a malformed result" });
    expect(parseCommandResult({ ok: false })).toEqual({ ok: false, error: "Unknown engine error" });
    expect(parseCommandResult({ ok: true, data: 3 })).toEqual({ ok: true });
  });

  it("routes dfx_state, dfx_transport and dfx_spectrum to subscribers and drops malformed payloads", () => {
    const fake = fakeBackend();
    const engine = createJuceEngine({ backend: fake.backend });
    const got: string[] = [];
    engine.on("state", (s) => got.push(`state ${s.mode}`));
    engine.on("transport", (t) => got.push(`transport ${t.ppq}`));
    engine.on("spectrum", (f) => got.push(`spectrum ${f.output.rms}${f.ppq === undefined ? "" : ` at ${f.ppq}`}`));

    const state = freshState();
    fake.emit("dfx_state", state);
    fake.emit("dfx_state", { ...state, mode: "build", build: { ...state.build, on: true } });
    fake.emit("dfx_state", { ...state, build: { ...state.build, banks: [{ pads: [] }] } });
    fake.emit("dfx_state", { ...state, build: { ...state.build, dropped: 0 } });
    fake.emit("dfx_state", { ...state, build: { ...state.build, levers: [null, null, null] } });
    fake.emit("dfx_state", { ...state, version: 2 });
    fake.emit("dfx_state", { ...state, mode: "chain" });
    fake.emit("dfx_state", { ...state, single: { ...state.single, verb: undefined } });
    fake.emit("dfx_state", { ...state, step: { ...state.step, rows: { ...state.step.rows, echo: { on: true } } } });
    fake.emit("dfx_state", { ...state, global: { mix: 1, output: 0 } });
    fake.emit("dfx_transport", { ppq: 1.5, bpm: 124, playing: true, source: "host" });
    fake.emit("dfx_transport", { ppq: 1.6, bpm: 124, playing: true, source: "daw" });
    fake.emit("dfx_spectrum", { input: side, output: side });
    fake.emit("dfx_spectrum", { input: side, output: { ...side, bands: [0, 1] } });
    fake.emit("dfx_spectrum", { input: side, output: { ...side, rms: Number.NaN } });
    fake.emit("dfx_spectrum", { input: side, output: side, ppq: 7.25 });
    fake.emit("dfx_spectrum", { input: side, output: side, ppq: "late" });
    fake.emit("dfx_spectrum", { input: { ...side, side: side.bands }, output: { ...side, side: side.bands }, ppq: 8 });
    fake.emit("dfx_spectrum", { input: side, output: { ...side, side: [0, 1] } });
    fake.emit("dfx_spectrum", { input: side, output: { ...side, side: side.bands.map(() => "loud") } });

    expect(got).toEqual(["state single", "state build", "transport 1.5", "spectrum 0.2", "spectrum 0.2 at 7.25", "spectrum 0.2 at 8"]);
    engine.dispose();
    expect(fake.listenerCount("dfx_state")).toBe(0);
    expect(fake.listenerCount("__juce__complete")).toBe(0);
  });

  it("hands on where the mouse is from dfx_hover, a point or null, and nothing else", () => {
    const fake = fakeBackend();
    const seen: HostHover[] = [];
    const stop = onHostHover(fake.backend, (at) => seen.push(at));
    fake.emit("dfx_hover", { x: 10, y: 20 });
    fake.emit("dfx_hover", null);
    fake.emit("dfx_hover", { x: "10" });
    stop();
    fake.emit("dfx_hover", { x: 1, y: 1 });
    expect(seen).toEqual([{ x: 10, y: 20 }, null]);
  });
});
