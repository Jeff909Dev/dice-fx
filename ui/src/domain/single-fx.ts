// The SINGLE chain's knobs as the UI draws them: each one's range, default and step straight from
// SINGLE_FX_SPECS, how its value reads (by its spec's unit, with FILTER's cutoff and PAN's side as
// the exceptions), and what it does, for its tooltip.

import { DELAY_TIMES, SINGLE_FX_KINDS, SINGLE_FX_SPECS, type SingleFxKind, type SingleParamId, type Unit } from "@shared/contract";

export type KnobSlot = "amount" | "a" | "b";
export const KNOB_SLOTS: readonly KnobSlot[] = ["amount", "a", "b"];

export type KnobModel = {
  id: SingleParamId;
  /** The knob's own label, under or in it. */
  label: string;
  /** The host parameter's name, "PITCH FINE": what a screen reader and the tooltip say. */
  name: string;
  min: number;
  max: number;
  defaultValue: number;
  /** The knob's quantum; undefined is continuous (the knob takes 1/1000 of the range). */
  step: number | undefined;
  /** The arc grows from the top: the default sits in the middle of the range, where the knob does nothing. A note value never does. */
  bipolar: boolean;
  /** The value inside the dial, five characters at most. */
  dial: (value: number) => string;
  /** The value with its unit: the tooltip and aria-valuetext. */
  text: (value: number) => string;
  /** What it does, after its value in the tooltip. */
  hint: string;
};

/** A real minus sign, a plus on the positive side, nothing on zero. */
const signed = (n: number) => (n === 0 ? "0" : `${n > 0 ? "+" : "−"}${Math.abs(n)}`);
const pct = (v: number) => Math.round(v * 100);
/** DELAY's TIME: the note its index names. */
const note = (v: number) => DELAY_TIMES[Math.min(DELAY_TIMES.length - 1, Math.max(0, Math.round(v)))]!.label;

/** How a value of each unit reads, in the dial and spelled out. */
const UNIT_TEXT: Record<Unit, { dial: (v: number) => string; text: (v: number) => string }> = {
  "%": { dial: (v) => String(pct(v)), text: (v) => `${pct(v)} %` },
  bipolar: { dial: (v) => signed(pct(v)), text: (v) => `${signed(pct(v))} %` },
  st: { dial: (v) => signed(Math.round(v)), text: (v) => `${signed(Math.round(v))} st` },
  ct: { dial: (v) => signed(Math.round(v)), text: (v) => `${signed(Math.round(v))} ct` },
  x: { dial: (v) => v.toFixed(2), text: (v) => `${v.toFixed(2)}×` },
  dB: { dial: (v) => signed(Math.round(v * 10) / 10), text: (v) => `${signed(Math.round(v * 10) / 10)} dB` },
  note: { dial: note, text: (v) => `${note(v)} note` },
};

/** dsp::knobQ for the low-pass: the knob goes through 1 - (1 - x)^1.5 before the sweep (contract.ts § SINGLE, filter). */
const LOW_PASS_Q = 1.5;

/**
 * FILTER's cutoff in Hz, as the engine works it out: below 0 a low-pass from 20 kHz down to 200 Hz,
 * above 0 a high-pass from 20 Hz up to 5 kHz (this plugin has no LOW CUT), both exponential. Null at
 * 0, where the filter is off.
 */
export function filterCutoffHz(amount: number): number | null {
  if (Math.abs(amount) < 0.005) return null;
  if (amount < 0) return 20000 * 0.01 ** (1 - (1 + amount) ** LOW_PASS_Q);
  return 20 * (5000 / 20) ** amount;
}

/** The cutoff in the FILTER dial, five characters at most: "HP360", "LP2k5", "LP12k", "OFF". */
export function filterDial(amount: number): string {
  const hz = filterCutoffHz(amount);
  if (hz === null) return "OFF";
  const type = amount < 0 ? "LP" : "HP";
  if (Math.round(hz) < 1000) return `${type}${Math.round(hz)}`;
  const tenths = Math.round(hz / 100);
  return tenths < 100 ? `${type}${Math.floor(tenths / 10)}k${tenths % 10 || ""}` : `${type}${Math.round(hz / 1000)}k`;
}

/** The cutoff spelled out: "HP 360 Hz", "LP 2.0 kHz", "Off". */
export function filterText(amount: number): string {
  const hz = filterCutoffHz(amount);
  if (hz === null) return "Off";
  const type = amount < 0 ? "LP" : "HP";
  return Math.round(hz) < 1000 ? `${type} ${Math.round(hz)} Hz` : `${type} ${(hz / 1000).toFixed(1)} kHz`;
}

/** PAN's side: "C" in the middle, "L40" or "R40". */
export function panText(amount: number): string {
  return Math.abs(amount) < 0.005 ? "C" : `${amount < 0 ? "L" : "R"}${pct(Math.abs(amount))}`;
}

/** The two knobs whose value is not a plain number of their unit. */
const TEXT_OVERRIDES: Partial<Record<SingleParamId, { dial: (v: number) => string; text: (v: number) => string }>> = {
  "filter.amount": { dial: filterDial, text: filterText },
  "pan.amount": { dial: panText, text: panText },
};

/** What each effect does, on its on/off and its main knob. */
export const KIND_DOES: Record<SingleFxKind, string> = {
  pitch: "Transposes the track, in semitones",
  drive: "Saturates the track: warmer, then dirtier",
  crush: "Crushes the track: fewer bits and a lower rate",
  filter: "Left of centre a low-pass, right a high-pass; off in the middle",
  punch: "Shapes the hits: right for harder attacks, left for softer ones",
  pan: "Places the track left or right",
  delay: "Echoes the track in time with the song; the echoes ring on when the knob drops",
  verb: "Adds the reverb to the track",
};

/** What each modifier does. */
const MODIFIER_DOES: Record<SingleFxKind, { a: string; b: string }> = {
  pitch: { a: "Fine-tunes the shift in cents", b: "Shifted against dry: 100 % is all shifted" },
  drive: { a: "Darker to the left, brighter to the right: colours the drive", b: "Driven against dry" },
  crush: { a: "Left crushes the bits only, right lowers the rate only; the middle does both", b: "Crushed against dry" },
  filter: { a: "Resonance at the cutoff", b: "Moves the cutoff up and down once a bar, in time with the song" },
  punch: { a: "How fast the hits are caught: left slower, right faster", b: "Right for longer tails, left for shorter ones" },
  pan: { a: "Stereo width: 0 is mono, 1 as it comes, 2 twice as wide", b: "Pans left and right once a bar, in time with the song" },
  delay: { a: "The echo's length in notes, in time with the song", b: "How many repeats: each one darker than the last" },
  verb: { a: "The room's size", b: "How fast the highs fade in the tail" },
};

/** A knob of the chain, from its spec. */
export function knobModel(kind: SingleFxKind, slot: KnobSlot): KnobModel {
  const spec = SINGLE_FX_SPECS[kind][slot];
  const id: SingleParamId = `${kind}.${slot}`;
  const text = TEXT_OVERRIDES[id] ?? UNIT_TEXT[spec.unit];
  return {
    id,
    label: spec.label,
    name: slot === "amount" ? spec.label : `${SINGLE_FX_SPECS[kind].label} ${spec.label}`,
    min: spec.min,
    max: spec.max,
    defaultValue: spec.default,
    step: spec.step > 0 ? spec.step : undefined,
    bipolar: spec.unit !== "note" && spec.min < spec.default && spec.default < spec.max && spec.default === (spec.min + spec.max) / 2,
    dial: text.dial,
    text: text.text,
    hint: slot === "amount" ? KIND_DOES[kind] : MODIFIER_DOES[kind][slot],
  };
}

/** Every knob of the chain, by kind, in chain order. */
export const CHAIN_KNOBS: Record<SingleFxKind, Record<KnobSlot, KnobModel>> = Object.fromEntries(
  SINGLE_FX_KINDS.map((kind) => [kind, { amount: knobModel(kind, "amount"), a: knobModel(kind, "a"), b: knobModel(kind, "b") }]),
) as Record<SingleFxKind, Record<KnobSlot, KnobModel>>;
