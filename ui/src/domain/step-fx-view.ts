// What the STEP FX panel draws and sends, as data: the grid's beat and bar emphasis, the painted
// steps, and the seed each throw of the dice carries. The pattern itself, and the step under the
// transport (stepAt), live in shared/step-fx.ts.

import { STEP_AMOUNT_KINDS, STEP_FX_KINDS, STEP_FX_SPECS, STEP_OPTION_KINDS, STEP_RATE_BEATS, type StepFx, type StepFxKind } from "@shared/contract";

export type StepEmphasis = "bar" | "beat" | "off";

/** A bar's first step, a beat's first step, or a step between beats. */
export function stepEmphasis(fx: Pick<StepFx, "rate">, step: number): StepEmphasis {
  const perBeat = Math.round(1 / STEP_RATE_BEATS[fx.rate]);
  if (step % (4 * perBeat) === 0) return "bar";
  return step % perBeat === 0 ? "beat" : "off";
}

/** Painted steps over every row, on or off. */
export function paintedSteps(fx: StepFx): number {
  return STEP_FX_KINDS.reduce((n, k) => n + fx.rows[k].steps.length, 0);
}

/** Every row emptied; each keeps its on/off and its settings. */
export function clearSteps(fx: StepFx): StepFx {
  const rows = { ...fx.rows };
  for (const k of STEP_FX_KINDS) rows[k] = { ...rows[k], steps: [] };
  return { ...fx, rows };
}

const random32 = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

/** A random seed 0..2^32 − 1 for step.dice: a new pattern each throw. */
export const newSeed = () => random32() >>> 0;

/** What each row does: its name's tooltip.  */
export const ROW_DOES: Record<StepFxKind, string> = {
  repeat: "Repeats a slice from the start of each run",
  reverse: "Plays each run backwards",
  tape: "Slows each run to a stop, or speeds it up from one",
  gate: "Silences the steps",
  filter: "Filters the steps",
  crush: "Crushes bits and rate on the steps",
  echo: "Throws the steps into an echo that rings on",
  verb: "Throws the steps into the reverb",
};

/** What a row's amount sets, after its value in the tooltip. */
const AMOUNT_DOES: Record<StepAmountKind, string> = {
  gate: "How far the steps go silent",
  filter: "How far the filter closes on the steps",
  crush: "How hard the steps are crushed",
  echo: "How long the echo rings on",
  verb: "How much of the steps goes into the reverb",
};

/** What each of a row's choices does, in the order of STEP_FX_SPECS' options. */
export const OPTION_DOES: Record<StepOptionKind, readonly string[]> = {
  repeat: ["Repeat a 1/16 note slice", "Repeat a 1/32 note slice", "Repeat a 1/64 note slice"],
  tape: ["Slow each run to a stop", "Speed each run up from a stop"],
  filter: ["Low-pass: the steps lose their highs", "High-pass: the steps lose their lows"],
  echo: ["Echo every 1/16 note", "Echo every 1/8 note", "Echo every 3/16 note"],
};

export type StepAmountKind = (typeof STEP_AMOUNT_KINDS)[number];
export type StepOptionKind = (typeof STEP_OPTION_KINDS)[number];

/** A row's amount knob: 0..1 in percent, its default and label from STEP_FX_SPECS. */
export type StepAmountModel = { id: `step.${StepAmountKind}.amount`; label: string; defaultValue: number; hint: string };

export function stepAmountModel(kind: StepAmountKind): StepAmountModel {
  const amount = STEP_FX_SPECS[kind].amount;
  if (!amount) throw new Error(`STEP ${kind} has no amount`);
  return { id: `step.${kind}.amount`, label: amount.label, defaultValue: amount.default, hint: AMOUNT_DOES[kind] };
}

export const isAmountKind = (kind: StepFxKind): kind is StepAmountKind => (STEP_AMOUNT_KINDS as readonly StepFxKind[]).includes(kind);
export const isOptionKind = (kind: StepFxKind): kind is StepOptionKind => (STEP_OPTION_KINDS as readonly StepFxKind[]).includes(kind);
