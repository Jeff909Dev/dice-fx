import {
  PARAMS,
  SINGLE_FX_KINDS,
  SINGLE_FX_SPECS,
  STEP_AMOUNT_KINDS,
  STEP_FX_KINDS,
  STEP_FX_SPECS,
  STEP_OPTION_KINDS,
} from "@shared/contract";
import { DEFAULT_PRESET } from "@shared/contract";
import { PRESETS, resolvePreset } from "@shared/presets";
import { describe, expect, it } from "vitest";
import { freshState, paramsOf } from "./bridge/mock";
import { placeOf } from "./domain/params";

describe("contract", () => {
  it("lists exactly the STEP rows with an amount and with an option", () => {
    expect([...STEP_AMOUNT_KINDS]).toEqual(STEP_FX_KINDS.filter((k) => STEP_FX_SPECS[k].amount !== null));
    expect([...STEP_OPTION_KINDS]).toEqual(STEP_FX_KINDS.filter((k) => STEP_FX_SPECS[k].options.length > 0));
  });

  it("places every parameter in EngineState, and a fresh state holds each at its default", () => {
    for (const p of PARAMS) expect(placeOf(p.id), p.id).not.toBeNull();
    expect(paramsOf(freshState())).toEqual(Object.fromEntries(PARAMS.map((p) => [p.id, p.default])));
  });

  it("starts on INIT: every kind on at its spec's defaults, the first preset", () => {
    expect(PRESETS[0]?.name).toBe(DEFAULT_PRESET);
    const chain = resolvePreset(DEFAULT_PRESET);
    for (const k of SINGLE_FX_KINDS) {
      const spec = SINGLE_FX_SPECS[k];
      expect(chain?.[k]).toEqual({ on: true, amount: spec.amount.default, a: spec.a.default, b: spec.b.default });
    }
    expect(freshState().single).toEqual(chain);
    expect(freshState().preset).toEqual({ name: DEFAULT_PRESET, modified: false });
  });

  it("gives every preset a unique name, a description and only known kinds and slots, inside their ranges", () => {
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    expect(PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const p of PRESETS) {
      expect(p.description.length, p.name).toBeGreaterThan(20);
      for (const [kind, slot] of Object.entries(p.single)) {
        const spec = SINGLE_FX_SPECS[kind as keyof typeof SINGLE_FX_SPECS];
        expect(spec, `${p.name} ${kind}`).toBeDefined();
        for (const [key, value] of Object.entries(slot)) {
          if (key === "on") continue;
          const knob = spec[key as "amount" | "a" | "b"];
          expect(knob, `${p.name} ${kind}.${key}`).toBeDefined();
          expect(value as number).toBeGreaterThanOrEqual(knob.min);
          expect(value as number).toBeLessThanOrEqual(knob.max);
        }
      }
    }
  });
});
