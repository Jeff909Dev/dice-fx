// The in-browser engine: every message of shared/contract.ts, with the engine's rules from shared/
// (paramValue, normalizeStepFx, diceStepFx, the presets) and a synthesized spectrogram. The UI runs
// on it outside the plugin, in `npm run dev` and in `npm run shots`.

import {
  BUILD_LENGTHS,
  DEFAULT_PRESET,
  GROUP_IDS,
  INTERNAL_BPM,
  MODES,
  PARAMS,
  SPECTRUM_FPS,
  keepParam,
  type Command,
  type CommandResult,
  type EngineState,
  type GroupId,
  type Mode,
  type ParamId,
  type SingleFx,
} from "@shared/contract";
import { resolvePreset, sameChain } from "@shared/presets";
import { defaultStepFx, diceStepFx, withGrid } from "@shared/step-fx";
import { paramOf, placeOf, withParam } from "../../domain/params";
import type { Engine, EngineEventMap, EngineEventName, Unsubscribe } from "../types";
import { demoBanks, freshBuild } from "./banks";
import { createMockAnalyser } from "./spectrum";

export type MockOptions = {
  mode: Mode | "build";
  demoBanks: boolean;
  preset: string;
  /** The internal clock plays from the start. */
  play: boolean;
  bpm: number;
  bypass: boolean;
  /** A grid dealt at the start with this seed (drums, density 0.5); null: an empty grid. */
  dice: number | null;
  /** Parameters set after the preset, in order: what a shot starts from. */
  set: readonly { id: string; value: number }[];
  /** The 30 Hz ticks and frames run; off, only state changes go out (unit tests). */
  ticks: boolean;
};

export const DEFAULT_MOCK: MockOptions = { mode: "single", demoBanks: false, preset: DEFAULT_PRESET, play: false, bpm: INTERNAL_BPM.default, bypass: false, dice: null, set: [], ticks: true };

/** "drive.amount:0.8,drive.a:-0.5": each pair a param.set; what does not parse is left out. */
function parseSet(text: string | null): MockOptions["set"] {
  if (!text) return [];
  return text.split(",").flatMap((pair) => {
    const [id, value] = pair.split(":");
    const n = Number(value);
    return id && value !== undefined && Number.isFinite(n) ? [{ id, value: n }] : [];
  });
}

/** ?mode=step&preset=LO-FI&play=1&bpm=128&bypass=1&dice=7&set=drive.amount:0.8,drive.a:-0.5 */
export function mockOptionsFromSearch(search: string): MockOptions {
  const q = new URLSearchParams(search);
  const mode = q.get("mode");
  const bpm = Number(q.get("bpm"));
  const dice = q.get("dice");
  return {
    ...DEFAULT_MOCK,
    demoBanks: q.get("banks") === "demo",
    mode: mode === "build" ? mode : (MODES as readonly string[]).includes(mode ?? "") ? (mode as Mode) : "single",
    preset: q.get("preset") ?? DEFAULT_PRESET,
    play: q.get("play") === "1",
    bpm: Number.isFinite(bpm) && bpm >= INTERNAL_BPM.min && bpm <= INTERNAL_BPM.max ? bpm : INTERNAL_BPM.default,
    bypass: q.get("bypass") === "1",
    dice: dice !== null && /^\d+$/.test(dice) ? Number(dice) : null,
    set: parseSet(q.get("set")),
  };
}

/** A fresh instance: every parameter at its default, the default grid, INIT. */
export function freshState(): EngineState {
  let state: EngineState = {
    version: 1,
    mode: "single",
    baseMode: "single",
    build: freshBuild(),
    single: resolvePreset(DEFAULT_PRESET) as SingleFx,
    step: defaultStepFx(),
    global: { mix: 1, output: 0, bypass: false },
    preset: { name: DEFAULT_PRESET, modified: false },
    internalBpm: INTERNAL_BPM.default,
    transport: { source: "internal", bpm: INTERNAL_BPM.default, playing: false },
    standalone: true,
  };
  for (const spec of PARAMS) state = withParam(state, spec.id, spec.default);
  return state;
}

const withPresetState = (state: EngineState): EngineState => ({
  ...state,
  preset: { name: state.preset.name, modified: !sameChain(state.single, resolvePreset(state.preset.name)) },
});

/** What the engine does with a command, as a pure step: the next state, or why it was rejected. */
export function applyCommand(state: EngineState, cmd: Command): { state: EngineState } | { error: string } {
  switch (cmd.type) {
    case "ui.ready":
      return { state };
    case "param.set": {
      const kept = keepParam(cmd.id, cmd.value);
      if (!kept.ok) return { error: kept.error };
      const next = withPresetState(withParam(state, kept.id, kept.value));
      if (!next.build.on || (kept.id === "build.amount" && state.build.amount >= 0.05 && kept.value < 0.05)) next.build = { ...next.build, dropped: false };
      if (next.build.on && next.build.drop && !state.build.drop && !state.transport.playing) next.build.dropped = true;
      return { state: next };
    }
    case "param.gesture":
      if (!placeOf(cmd.id)) return { error: `Unknown parameter ${cmd.id}` };
      if (typeof cmd.begin !== "boolean") return { error: "param.gesture needs begin: true or false" };
      return { state };
    case "step.setGrid":
      if (typeof cmd.grid !== "object" || cmd.grid === null) return { error: "step.setGrid needs a grid" };
      return { state: { ...state, step: withGrid(state.step, cmd.grid) } };
    case "step.dice": {
      const { seed, density, group } = cmd;
      if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isFinite(density))
        return { error: "step.dice needs a whole seed (0..2^32-1) and a density" };
      if (!(GROUP_IDS as readonly string[]).includes(group)) return { error: `Unknown group ${group}` };
      return { state: { ...state, step: diceStepFx(seed, Math.min(1, Math.max(0, density)), state.step, group as GroupId) } };
    }
    case "preset.load": {
      const chain = resolvePreset(cmd.name);
      if (!chain) return { error: `Unknown preset ${cmd.name}` };
      return { state: { ...state, single: chain, preset: { name: cmd.name, modified: false } } };
    }
    case "transport.setPlaying":
      if (typeof cmd.playing !== "boolean") return { error: "transport.setPlaying needs playing: true or false" };
      return { state: { ...state, transport: { ...state.transport, playing: cmd.playing } } };
    case "transport.setBpm": {
      if (!Number.isFinite(cmd.bpm)) return { error: "transport.setBpm needs a bpm" };
      const bpm = Math.min(INTERNAL_BPM.max, Math.max(INTERNAL_BPM.min, cmd.bpm));
      return { state: { ...state, internalBpm: bpm, transport: { ...state.transport, bpm } } };
    }
  }
}

export function createMockEngine(options: MockOptions = DEFAULT_MOCK): Engine {
  const listeners: { [E in EngineEventName]: Set<(payload: EngineEventMap[E]) => void> } = { state: new Set(), transport: new Set(), spectrum: new Set() };
  const emit = <E extends EngineEventName>(event: E, payload: EngineEventMap[E]) => listeners[event].forEach((fn) => fn(payload));

  let state = freshState();
  if (options.demoBanks) state.build.banks = demoBanks(options.bpm);
  const boot = (cmd: Command) => {
    const r = applyCommand(state, cmd);
    if ("state" in r) state = r.state;
  };
  boot({ type: "preset.load", name: options.preset });
  if (options.mode === "build") boot({ type: "param.set", id: "build.on", value: 1 });
  else boot({ type: "param.set", id: "mode", value: MODES.indexOf(options.mode) });
  boot({ type: "param.set", id: "bypass", value: Number(options.bypass) });
  boot({ type: "transport.setBpm", bpm: options.bpm });
  boot({ type: "transport.setPlaying", playing: options.play });
  for (const { id, value } of options.set) boot({ type: "param.set", id: id as ParamId, value });
  if (options.dice !== null) boot({ type: "step.dice", seed: options.dice, density: 0.5, group: "drums" });

  // The internal clock: stopped, it sits at ppq 0 (contract.ts § Transport).
  let ppq = 0;
  let last = performance.now();
  const analyser = createMockAnalyser();
  const nextPhrase = () => {
    const phrase = Number(BUILD_LENGTHS[state.build.length]) * 4;
    return (Math.floor(ppq / phrase) + 1) * phrase;
  };
  let landing = state.build.on && state.build.drop && state.transport.playing ? nextPhrase() : null;
  const land = () => {
    landing = null;
    state = { ...state, build: { ...state.build, dropped: true } };
  };
  const tick = () => {
    const now = performance.now();
    const { bpm, playing } = state.transport;
    const dt = (now - last) / 1000;
    ppq = playing ? ppq + (dt / 60) * bpm : 0;
    last = now;
    if (landing !== null && ppq >= landing) {
      land();
      emit("state", state);
    }
    emit("transport", { ppq, bpm, playing, source: "internal" });
    emit("spectrum", analyser.frame(state, ppq, playing, dt));
  };
  const timer = options.ticks ? setInterval(tick, 1000 / SPECTRUM_FPS) : null;

  async function send(cmd: Command): Promise<CommandResult> {
    const r = applyCommand(state, cmd);
    if ("error" in r) return { ok: false, error: r.error };
    const changed = r.state !== state || cmd.type === "ui.ready";
    const arm = r.state.build.on && r.state.build.drop && !state.build.drop && !state.build.dropped;
    state = r.state;
    if (!state.build.on) landing = null;
    if (arm) landing = nextPhrase();
    if (!state.transport.playing && landing !== null) land();
    if (changed) {
      analyser.observe(state);
      emit("state", state);
    }
    return { ok: true };
  }

  function on<E extends EngineEventName>(event: E, listener: (payload: EngineEventMap[E]) => void): Unsubscribe {
    listeners[event].add(listener);
    return () => listeners[event].delete(listener);
  }

  return {
    kind: "mock",
    send,
    on,
    dispose() {
      if (timer) clearInterval(timer);
      for (const set of Object.values(listeners)) set.clear();
    },
  };
}

/** The mock's state reads every parameter the way the engine's does (a test pins it). */
export const paramsOf = (state: EngineState) => Object.fromEntries(PARAMS.map((p) => [p.id, paramOf(state, p.id)]));
