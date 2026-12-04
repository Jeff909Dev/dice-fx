// A host parameter's place in EngineState (shared/contract.ts § Host parameters): the value the
// UI draws for an id, and the state with one parameter changed, which the mock engine applies.

import {
  MODES,
  SINGLE_FX_KINDS,
  STEP_FX_KINDS,
  type EngineState,
  type ParamId,
  type SingleFxKind,
  type SingleSlot,
  type StepFxKind,
} from "@shared/contract";

type Place =
  | { at: "mode" }
  | { at: "global"; key: "mix" | "output" | "bypass" }
  | { at: "single"; kind: SingleFxKind; slot: SingleSlot }
  | { at: "step"; kind: StepFxKind; field: "on" | "amount" | "option" };

/** Where an id lives in EngineState; null for an id that is not a parameter. */
export function placeOf(id: string): Place | null {
  if (id === "mode") return { at: "mode" };
  if (id === "mix" || id === "output" || id === "bypass") return { at: "global", key: id };
  const parts = id.split(".");
  if (parts.length === 2) {
    const [kind, slot] = parts as [string, string];
    if ((SINGLE_FX_KINDS as readonly string[]).includes(kind) && ["on", "amount", "a", "b"].includes(slot))
      return { at: "single", kind: kind as SingleFxKind, slot: slot as SingleSlot };
  }
  if (parts.length === 3 && parts[0] === "step") {
    const [, kind, field] = parts as [string, string, string];
    if ((STEP_FX_KINDS as readonly string[]).includes(kind) && ["on", "amount", "option"].includes(field))
      return { at: "step", kind: kind as StepFxKind, field: field as "on" | "amount" | "option" };
  }
  return null;
}

/** A parameter's value as it crosses the bridge: a bool 0 or 1, a choice its index. */
export function paramOf(state: EngineState, id: ParamId): number {
  const place = placeOf(id);
  if (!place) throw new Error(`Not a parameter: ${id}`);
  switch (place.at) {
    case "mode":
      return MODES.indexOf(state.mode);
    case "global":
      return place.key === "bypass" ? Number(state.global.bypass) : state.global[place.key];
    case "single": {
      const slot = state.single[place.kind];
      return place.slot === "on" ? Number(slot.on) : slot[place.slot];
    }
    case "step": {
      const row = state.step.rows[place.kind];
      return place.field === "on" ? Number(row.on) : row[place.field];
    }
  }
}

/** `state` with one parameter at `value`, a value paramValue already kept. */
export function withParam(state: EngineState, id: ParamId, value: number): EngineState {
  const place = placeOf(id);
  if (!place) throw new Error(`Not a parameter: ${id}`);
  switch (place.at) {
    case "mode":
      return { ...state, mode: MODES[value] ?? "single" };
    case "global":
      return { ...state, global: { ...state.global, [place.key]: place.key === "bypass" ? value >= 0.5 : value } };
    case "single": {
      const slot = state.single[place.kind];
      return { ...state, single: { ...state.single, [place.kind]: { ...slot, [place.slot]: place.slot === "on" ? value >= 0.5 : value } } };
    }
    case "step": {
      const row = state.step.rows[place.kind];
      const next = { ...row, [place.field]: place.field === "on" ? value >= 0.5 : value };
      return { ...state, step: { ...state.step, rows: { ...state.step.rows, [place.kind]: next } } };
    }
  }
}
