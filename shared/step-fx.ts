// STEP FX as data (contract.ts § STEP): the default grid, the boundary's normalisation, the paint,
// the grid's split from its parameters, the step under the transport, and the dice.
// The engine mirrors normalizeStepFx and diceStepFx in C++
// (plugin/src/domain/StepFx.cpp); shared/golden holds the cases both sides run.

import {
  STEP_COUNTS,
  STEP_FX_KINDS,
  STEP_FX_POSITION_KINDS,
  STEP_FX_SPECS,
  STEP_RATE_BEATS,
  STEP_RATES,
  type GroupId,
  type StepCount,
  type StepFx,
  type StepFxKind,
  type StepFxRow,
  type StepGrid,
} from "./contract";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const isPosition = (kind: StepFxKind) => (STEP_FX_POSITION_KINDS as readonly StepFxKind[]).includes(kind);

function defaultRow(kind: StepFxKind): StepFxRow {
  const spec = STEP_FX_SPECS[kind];
  return { on: true, steps: [], amount: spec.amount?.default ?? 0, option: spec.option };
}

/** 16 steps of a 16th, every row on and empty, each at its spec's defaults. */
export function defaultStepFx(): StepFx {
  const rows = {} as Record<StepFxKind, StepFxRow>;
  for (const kind of STEP_FX_KINDS) rows[kind] = defaultRow(kind);
  return { steps: 16, rate: "1/16", rows };
}

/**
 * What the engine keeps of a StepFx it is sent: steps 16 or 32 and a known rate (else 16 and a
 * 16th), amounts clamped to 0..1 (0 for a kind without one), an option in range (else the
 * default), each row's steps whole, in range, distinct and ascending, and a step held by more
 * than one of tape, reverse and repeat kept by the first of them.
 */
export function normalizeStepFx(fx: StepFx): StepFx {
  const steps: StepCount = (STEP_COUNTS as readonly number[]).includes(fx.steps) ? fx.steps : 16;
  const rate = STEP_RATES.includes(fx.rate) ? fx.rate : "1/16";
  const rows = {} as Record<StepFxKind, StepFxRow>;
  for (const kind of STEP_FX_KINDS) {
    const spec = STEP_FX_SPECS[kind];
    const raw: Partial<StepFxRow> = fx.rows?.[kind] ?? {};
    const amount = spec.amount === null ? 0 : typeof raw.amount === "number" && Number.isFinite(raw.amount) ? clamp01(raw.amount) : spec.amount.default;
    const option = Number.isInteger(raw.option) && raw.option! >= 0 && raw.option! < spec.options.length ? raw.option! : spec.option;
    const list = Array.isArray(raw.steps) ? raw.steps.filter((s) => Number.isInteger(s) && s >= 0 && s < steps) : [];
    rows[kind] = { on: typeof raw.on === "boolean" ? raw.on : true, steps: [...new Set(list)].sort((a, b) => a - b), amount, option };
  }
  const held = new Set<number>();
  for (const kind of STEP_FX_POSITION_KINDS) {
    rows[kind] = { ...rows[kind], steps: rows[kind].steps.filter((s) => !held.has(s)) };
    for (const s of rows[kind].steps) held.add(s);
  }
  return { steps, rate, rows };
}

/** Sets or clears one step of a row. Painting tape, reverse or repeat on a step clears it in the other two. */
export function paintStep(fx: StepFx, kind: StepFxKind, step: number, on: boolean): StepFx {
  const rows = { ...fx.rows };
  const set = (k: StepFxKind, value: boolean) => {
    const has = rows[k].steps.includes(step);
    if (has === value) return;
    rows[k] = { ...rows[k], steps: value ? [...rows[k].steps, step].sort((a, b) => a - b) : rows[k].steps.filter((s) => s !== step) };
  };
  set(kind, on);
  if (on && isPosition(kind)) for (const other of STEP_FX_POSITION_KINDS) if (other !== kind) set(other, false);
  return { ...fx, rows };
}

/** The grid at 16 or 32 steps, sounding the same: 16 to 32 plays the pattern twice, 32 to 16 keeps its first half. */
export function withStepCount(fx: StepFx, steps: StepCount): StepFx {
  if (steps === fx.steps) return fx;
  const rows = {} as Record<StepFxKind, StepFxRow>;
  for (const kind of STEP_FX_KINDS) {
    const row = fx.rows[kind];
    rows[kind] = { ...row, steps: steps > fx.steps ? [...row.steps, ...row.steps.map((s) => s + fx.steps)] : row.steps.filter((s) => s < steps) };
  }
  return { ...fx, steps, rows };
}

/** Whether any row that is on has a step: a grid without one plays its input as it is. */
export function hasStepFx(fx: StepFx): boolean {
  return STEP_FX_KINDS.some((k) => fx.rows[k].on && fx.rows[k].steps.length > 0);
}

/** The pattern's length in beats. */
export function patternBeats(fx: StepFx): number {
  return fx.steps * STEP_RATE_BEATS[fx.rate];
}

/** The StepFx's grid alone, what step.setGrid sends. */
export function gridOf(fx: StepFx): StepGrid {
  const rows = {} as Record<StepFxKind, number[]>;
  for (const kind of STEP_FX_KINDS) rows[kind] = [...fx.rows[kind].steps];
  return { steps: fx.steps, rate: fx.rate, rows };
}

/** fx with grid's steps, rate and row steps, each row keeping its on, amount and option. */
export function withGrid(fx: StepFx, grid: StepGrid): StepFx {
  const rows = {} as Record<StepFxKind, StepFxRow>;
  for (const kind of STEP_FX_KINDS) rows[kind] = { ...fx.rows[kind], steps: [...(grid.rows[kind] ?? [])] };
  return normalizeStepFx({ steps: grid.steps, rate: grid.rate, rows });
}

/**
 * The step of the pattern under the transport at `ppq`: the grid is anchored to ppq 0 and runs back
 * before it as it runs forward, as the engine plays it (contract.ts § STEP, shared/golden/step-at.json).
 */
export function stepAt(fx: Pick<StepFx, "steps" | "rate">, ppq: number): number {
  const g = Math.floor(ppq / STEP_RATE_BEATS[fx.rate] + 1e-9);
  return ((g % fx.steps) + fx.steps) % fx.steps;
}

// ---------------------------------------------------------------------------------------------
// The dice

/** mulberry32: the dice's generator, 32-bit integer steps the engine repeats exactly. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often each kind comes up in each role group, in STEP_FX_KINDS order. Bass gets no echo or verb. */
export const STEP_DICE_WEIGHTS: Record<GroupId, readonly number[]> = {
  drums: [4, 2, 1, 2, 1, 1, 1, 0.5],
  bass: [1, 0.5, 2, 3, 2, 0.5, 0, 0],
  music: [1, 2, 1, 2, 2, 0.5, 2, 2],
  vocal: [2, 1, 1, 1, 1, 0, 4, 3],
  fx: [1, 2, 1, 1, 1, 1, 2, 2],
};

function pick(rng: () => number, weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r < 0 && weights[i]! > 0) return i;
  }
  let last = weights.length - 1;
  while (last > 0 && !(weights[last]! > 0)) last--;
  return last;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

type Slot = { end: number; weight: number; barEnd: boolean; last: boolean };

/**
 * A musical pattern for a track of `group`, on base's grid (its steps and rate; every row on, its
 * steps replaced, the params of the kinds it deals set and the others kept). Its events end where
 * a phrase breathes: the end of each bar (the pattern's last bar weighs most), the end of its
 * second beat, now and then the end of its first or third. 1 + floor(density · 3 · bars) events,
 * as many as there are places. Each event is 1/16 to 2 beats long (2 only into the pattern's end)
 * and takes a kind by the group's weights; a gate never lands on a step that moves where the output
 * reads, nor the other way round. The same seed deals the same pattern.
 */
export function diceStepFx(seed: number, density: number, base: StepFx, group: GroupId): StepFx {
  const rng = mulberry32(seed);
  const steps = base.steps;
  const rb = STEP_RATE_BEATS[base.rate];
  const perBeat = Math.round(1 / rb);
  const perBar = 4 * perBeat;
  const bars = Math.max(1, Math.round(steps / perBar));
  const slots: Slot[] = [];
  for (let b = 0; b < bars; b++) {
    const barStart = b * perBar;
    const end = Math.min(steps, barStart + perBar);
    const last = b === bars - 1;
    slots.push({ end, weight: last ? 4 : 2, barEnd: true, last });
    for (const [beat, weight] of [
      [2, 1],
      [1, 0.5],
      [3, 0.5],
    ] as const) {
      const at = barStart + beat * perBeat;
      if (at < end) slots.push({ end: at, weight, barEnd: false, last: false });
    }
  }

  const rows = {} as Record<StepFxKind, StepFxRow>;
  for (const kind of STEP_FX_KINDS) rows[kind] = { ...base.rows[kind], on: true, steps: [] };
  const dealt = new Set<StepFxKind>();
  const moved = new Set<number>();
  const gated = new Set<number>();
  const count = Math.min(slots.length, 1 + Math.floor(Math.min(1, Math.max(0, density)) * 3 * bars));

  for (let e = 0; e < count; e++) {
    const i = pick(rng, slots.map((s) => s.weight));
    const slot = slots.splice(i, 1)[0]!;
    const lengths = slot.barEnd ? [0.25, 0.5, 1, 2] : [0.25, 0.5];
    const lengthWeights = slot.barEnd ? [1, 2, 3, slot.last ? 1 : 0] : [2, 2];
    const beats = lengths[pick(rng, lengthWeights)]!;
    const n = Math.max(1, Math.round(beats / rb));
    const kind = STEP_FX_KINDS[pick(rng, STEP_DICE_WEIGHTS[group])]!;

    if (!dealt.has(kind)) {
      dealt.add(kind);
      const row = rows[kind];
      switch (kind) {
        case "repeat":
          row.option = beats <= 0.5 ? (rng() < 0.5 ? 1 : 2) : rng() < 0.5 ? 0 : 1;
          break;
        case "tape":
          row.option = rng() < 0.75 ? 0 : 1;
          break;
        case "gate":
          row.amount = 1;
          break;
        case "filter":
          row.option = group === "drums" ? 1 : group === "bass" || group === "music" ? 0 : rng() < 0.5 ? 0 : 1;
          row.amount = round2(0.55 + 0.3 * rng());
          break;
        case "crush":
          row.amount = round2(0.45 + 0.35 * rng());
          break;
        case "echo":
          row.option = rng() < 0.6 ? 2 : 1;
          row.amount = round2(0.35 + 0.25 * rng());
          break;
        case "verb":
          row.amount = round2(0.3 + 0.2 * rng());
          break;
        case "reverse":
          break;
      }
    }

    for (let s = Math.max(0, slot.end - n); s < slot.end; s++) {
      if (isPosition(kind)) {
        if (moved.has(s) || gated.has(s)) continue;
        moved.add(s);
      } else if (kind === "gate") {
        if (moved.has(s)) continue;
        gated.add(s);
      }
      if (!rows[kind].steps.includes(s)) rows[kind].steps.push(s);
    }
  }
  return normalizeStepFx({ steps, rate: base.rate, rows });
}
