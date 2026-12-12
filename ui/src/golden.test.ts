// The golden fixtures (shared/golden/*.json): each file pins one rule that the engine (C++) and the
// UI or its mock engine (TS) both implement, as cases of an input and the output the documented
// rule gives. plugin/tests/GoldenTests.cpp runs the same files against the engine, so a change on
// one side fails until the other side matches.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildMacro } from "@shared/build";
import { keepParam, PARAMS, type Command, type GroupId, type ParamId, type StepFx } from "@shared/contract";
import { levelDb } from "@shared/meter";
import { resolvePreset } from "@shared/presets";
import { spectrumDb, spectrumEdges } from "@shared/spectrum";
import { diceStepFx, mulberry32, normalizeStepFx, stepAt } from "@shared/step-fx";
import { applyCommand, freshState } from "@/bridge/mock/index";
import { paramOf } from "@/domain/params";

type Case = { name: string; input: unknown; expected: unknown };
type Golden = { about: string; tolerance?: number; cases: Case[] };
/** The TS implementations of a file's rule, by where they live: each one runs every case. */
type Implementations = Record<string, (input: never) => unknown>;

/** The first `count` draws of a generator, as the 32-bit words it divides by 2^32. */
const draws = (rng: () => number, count: number) => Array.from({ length: count }, () => rng() * 2 ** 32);

/** A command through the mock engine: the state it leaves, or "rejected: <why>". */
function mock<T>(cmd: Command, read: (state: ReturnType<typeof freshState>) => T): T | string {
  const r = applyCommand(freshState(), cmd);
  return "error" in r ? `rejected: ${r.error}` : read(r.state);
}

const RUNNERS: Record<string, Implementations> = {
  "build-macro": { "shared/build.ts buildMacro": buildMacro },
  params: {
    "shared/contract.ts PARAMS": () => PARAMS,
  },
  "param-set": {
    "shared/contract.ts keepParam": ({ id, value }: { id: string; value: unknown }) => {
      const kept = keepParam(id, value);
      return kept.ok ? kept.value : `rejected: ${kept.error}`;
    },
    "mock engine param.set": ({ id, value }: { id: ParamId; value: number }) => mock({ type: "param.set", id, value }, (s) => paramOf(s, id)),
  },
  presets: {
    "shared/presets.ts resolvePreset": ({ name }: { name: string }) => resolvePreset(name) ?? `rejected: Unknown preset ${name}`,
    "mock engine preset.load": ({ name }: { name: string }) => mock({ type: "preset.load", name }, (s) => s.single),
  },
  "spectrum-bands": {
    "shared/spectrum.ts spectrumEdges": () => spectrumEdges(),
  },
  "spectrum-db": {
    "shared/spectrum.ts spectrumDb": (power: number) => spectrumDb(power),
  },
  "level-db": {
    "shared/meter.ts levelDb": (amplitude: number) => levelDb(amplitude),
  },
  mulberry32: {
    "shared/step-fx.ts mulberry32": ({ seed, count }: { seed: number; count: number }) => draws(mulberry32(seed), count),
  },
  "step-fx-normalize": {
    "shared/step-fx.ts normalizeStepFx": (fx: StepFx) => normalizeStepFx(fx),
  },
  "step-at": {
    "shared/step-fx.ts stepAt": ({ steps, rate, ppq }: Pick<StepFx, "steps" | "rate"> & { ppq: number }) => stepAt({ steps, rate }, ppq),
  },
  "step-fx-dice": {
    "shared/step-fx.ts diceStepFx": ({ seed, density, base, group }: { seed: number; density: number; base: StepFx; group: GroupId }) =>
      diceStepFx(seed, density, normalizeStepFx(base), group),
  },
};

const dir = fileURLToPath(new URL("../../shared/golden", import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""))
  .sort();

/** Where `got` differs from `want`, one line each: numbers within `tol`, objects as unordered maps. */
function diff(got: unknown, want: unknown, tol: number, at: string): string[] {
  const show = (v: unknown) => JSON.stringify(v);
  if (typeof want === "number")
    return typeof got === "number" && Math.abs(got - want) <= tol ? [] : [`${at}: got ${show(got)}, expected ${show(want)}`];
  if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) return [`${at}: got ${show(got)}, expected ${show(want)}`];
    return want.flatMap((w, i) => diff(got[i], w, tol, `${at}[${i}]`));
  }
  if (want !== null && typeof want === "object") {
    if (got === null || typeof got !== "object" || Array.isArray(got)) return [`${at}: got ${show(got)}, expected ${show(want)}`];
    const g = got as Record<string, unknown>;
    const w = want as Record<string, unknown>;
    return [...new Set([...Object.keys(w), ...Object.keys(g)])].flatMap((k) =>
      !(k in g) ? [`${at}.${k}: missing, expected ${show(w[k])}`] : !(k in w) ? [`${at}.${k}: got ${show(g[k])}, not expected`] : diff(g[k], w[k], tol, `${at}.${k}`),
    );
  }
  return got === want ? [] : [`${at}: got ${show(got)}, expected ${show(want)}`];
}

describe("golden fixtures (shared/golden, also run by plugin/tests/GoldenTests.cpp)", () => {
  it("has a runner for every file and a file for every runner", () => {
    expect(files).toEqual(Object.keys(RUNNERS).sort());
  });

  for (const file of files) {
    const golden = JSON.parse(readFileSync(`${dir}/${file}.json`, "utf8")) as Golden;
    for (const [where, run] of Object.entries(RUNNERS[file] ?? {})) {
      it(`${file}: ${where}`, () => {
        expect(golden.cases.length).toBeGreaterThan(0);
        const failures = golden.cases.flatMap((c) => {
          let got: unknown;
          try {
            // Round-trip through JSON as the engine's output does: no undefined fields, no -0.
            got = JSON.parse(JSON.stringify(run(structuredClone(c.input) as never)) ?? "null");
          } catch (e) {
            got = `threw: ${e instanceof Error ? e.message : String(e)}`;
          }
          return diff(got, c.expected, golden.tolerance ?? 1e-9, "$").map((d) => `${c.name}: ${d}`);
        });
        expect(failures).toEqual([]);
      });
    }
  }
});
