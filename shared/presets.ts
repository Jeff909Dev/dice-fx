// The factory presets (contract.ts § Presets). The engine reads the same shared/presets.json as
// BinaryData and resolves it the same way (plugin/src/domain/Presets.cpp); shared/golden/presets.json
// pins both.

import { SINGLE_FX_KINDS, SINGLE_FX_SPECS, type PresetFile, type SingleFx } from "./contract";
import file from "./presets.json";

export const PRESETS = (file as PresetFile).presets;

/** A preset by its exact name as the whole SINGLE chain: what it gives, the rest at its spec's defaults (on: true). */
export function resolvePreset(name: string): SingleFx | null {
  const preset = PRESETS.find((p) => p.name === name);
  if (!preset) return null;
  const chain = {} as SingleFx;
  for (const kind of SINGLE_FX_KINDS) {
    const spec = SINGLE_FX_SPECS[kind];
    const given = preset.single[kind] ?? {};
    chain[kind] = { on: given.on ?? true, amount: given.amount ?? spec.amount.default, a: given.a ?? spec.a.default, b: given.b ?? spec.b.default };
  }
  return chain;
}

/** Whether `chain` is `preset` (null: no such preset) to within float noise: the preset menu's "modified". */
export function sameChain(chain: SingleFx, preset: SingleFx | null): boolean {
  if (!preset) return false;
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-6;
  return SINGLE_FX_KINDS.every((k) => chain[k].on === preset[k].on && near(chain[k].amount, preset[k].amount) && near(chain[k].a, preset[k].a) && near(chain[k].b, preset[k].b));
}
