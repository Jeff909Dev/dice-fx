import { PARAM_BY_ID, SINGLE_FX_KINDS, SINGLE_FX_SPECS, STEP_AMOUNT_KINDS, STEP_FX_KINDS, STEP_FX_SPECS, STEP_OPTION_KINDS } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { CHAIN_KNOBS, filterCutoffHz, KNOB_SLOTS } from "./single-fx";
import { isAmountKind, isOptionKind, stepAmountModel } from "./step-fx-view";

describe("the SINGLE chain's knobs", () => {
  it("take each knob's range, default and step from SINGLE_FX_SPECS, as the host parameter has them", () => {
    for (const kind of SINGLE_FX_KINDS)
      for (const slot of KNOB_SLOTS) {
        const spec = SINGLE_FX_SPECS[kind][slot];
        const knob = CHAIN_KNOBS[kind][slot];
        const param = PARAM_BY_ID.get(`${kind}.${slot}`);
        expect(knob.id).toBe(`${kind}.${slot}`);
        expect([knob.label, knob.min, knob.max, knob.defaultValue]).toEqual([spec.label, spec.min, spec.max, spec.default]);
        expect(knob.step ?? 0).toBe(spec.step);
        expect(param).toMatchObject({ type: "float", min: knob.min, max: knob.max, default: knob.defaultValue, name: knob.name });
      }
  });

  it("lists the chain in signal order, each kind with its main knob and the two modifiers the contract names", () => {
    expect(Object.keys(CHAIN_KNOBS)).toEqual(["pitch", "drive", "crush", "filter", "punch", "pan", "delay", "verb"]);
    const modifiers = SINGLE_FX_KINDS.map((k) => `${CHAIN_KNOBS[k].a.label}/${CHAIN_KNOBS[k].b.label}`);
    expect(modifiers).toEqual(["FINE/MIX", "TONE/MIX", "RATE/MIX", "RESO/MOTION", "SPEED/SUSTAIN", "WIDTH/AUTO", "TIME/FEEDBACK", "SIZE/DAMP"]);
  });

  it("grows the arc from the middle exactly where the default sits there, the place the knob does nothing", () => {
    const bipolar = SINGLE_FX_KINDS.flatMap((k) => KNOB_SLOTS.filter((s) => CHAIN_KNOBS[k][s].bipolar).map((s) => `${k}.${s}`));
    expect(bipolar).toEqual(["pitch.amount", "pitch.a", "drive.a", "crush.a", "filter.amount", "punch.amount", "punch.a", "punch.b", "pan.amount", "pan.a"]);
  });

  it("never draws DELAY's TIME from the middle: its dotted 8th sits mid-range, but a note is no amount", () => {
    const time = CHAIN_KNOBS.delay.a;
    expect(time.defaultValue).toBe((time.min + time.max) / 2);
    expect(time.bipolar).toBe(false);
  });

  it("reads DELAY's TIME as its note, 1/16 to 1/2, one note a step, the dotted 8th by default", () => {
    const time = CHAIN_KNOBS.delay.a;
    const notes = Array.from({ length: time.max - time.min + 1 }, (_, i) => time.dial(time.min + i));
    expect(notes).toEqual(["1/16", "1/8T", "1/8", "3/16", "1/4", "3/8", "1/2"]);
    expect([time.dial(time.defaultValue), time.text(time.defaultValue), time.text(1), time.step]).toEqual(["3/16", "3/16 note", "1/8T note", 1]);
    expect([CHAIN_KNOBS.delay.amount.text(0.35), CHAIN_KNOBS.delay.b.dial(0.6)]).toEqual(["35 %", "60"]);
  });

  it("reads each value in its unit, with a real minus sign", () => {
    const { pitch, drive, filter, pan, verb } = CHAIN_KNOBS;
    expect([pitch.amount.text(3), pitch.amount.text(-5), pitch.amount.text(0), pitch.amount.dial(7)]).toEqual(["+3 st", "−5 st", "0 st", "+7"]);
    expect([pitch.a.text(12.4), pitch.b.text(1), pitch.b.dial(0.456)]).toEqual(["+12 ct", "100 %", "46"]);
    expect([drive.a.text(-0.4), drive.a.dial(0.25), verb.a.text(0.72)]).toEqual(["−40 %", "+25", "72 %"]);
    expect([pan.a.text(1.6), pan.a.dial(1)]).toEqual(["1.60×", "1.00"]);
    expect([pan.amount.dial(0), pan.amount.dial(-0.4), pan.amount.dial(1)]).toEqual(["C", "L40", "R100"]);
    expect([filter.amount.dial(0), filter.amount.dial(-1), filter.amount.dial(1), filter.amount.text(1)]).toEqual(["OFF", "LP200", "HP5k", "HP 5.0 kHz"]);
    for (const kind of SINGLE_FX_KINDS)
      for (const slot of KNOB_SLOTS) {
        const knob = CHAIN_KNOBS[kind][slot];
        for (const v of [knob.min, knob.defaultValue, knob.max]) expect(knob.dial(v).length).toBeLessThanOrEqual(5);
      }
  });

  it("puts FILTER's cutoff where the engine does: a low-pass from 20 kHz to 200 Hz, a high-pass from 20 Hz to 5 kHz, off at 0", () => {
    expect(filterCutoffHz(0)).toBeNull();
    expect(filterCutoffHz(0.004)).toBeNull();
    expect(filterCutoffHz(-1)).toBeCloseTo(200, 6);
    const sweep = [-1, -0.75, -0.5, -0.25, -0.01, 0.01, 0.25, 0.5, 0.75, 1].map((a) => filterCutoffHz(a)!);
    // Each half sweeps one way: the low-pass opens toward the middle, the high-pass climbs away from it.
    expect(sweep.slice(0, 5)).toEqual([...sweep.slice(0, 5)].sort((a, b) => a - b));
    expect(sweep.slice(5)).toEqual([...sweep.slice(5)].sort((a, b) => a - b));
    expect(filterCutoffHz(-0.5)).toBeCloseTo(20000 * 0.01 ** (1 - 0.5 ** 1.5), 6);
    expect(filterCutoffHz(0.5)).toBeCloseTo(20 * Math.sqrt(250), 6);
    expect(filterCutoffHz(1)).toBeCloseTo(5000, 6);
  });
});

describe("the STEP rows' settings", () => {
  it("give each row with an amount its knob, 0 to 100 % from the row's default, as its host parameter", () => {
    expect(STEP_FX_KINDS.filter(isAmountKind)).toEqual([...STEP_AMOUNT_KINDS]);
    expect(STEP_FX_KINDS.filter(isOptionKind)).toEqual([...STEP_OPTION_KINDS]);
    for (const kind of STEP_AMOUNT_KINDS) {
      const model = stepAmountModel(kind);
      expect(model.id).toBe(`step.${kind}.amount`);
      expect(model.label).toBe(STEP_FX_SPECS[kind].amount?.label);
      expect(PARAM_BY_ID.get(model.id)).toMatchObject({ type: "float", min: 0, max: 1, default: model.defaultValue });
    }
    for (const kind of STEP_OPTION_KINDS) expect(PARAM_BY_ID.get(`step.${kind}.option`)).toMatchObject({ type: "choice", choices: STEP_FX_SPECS[kind].options });
  });
});
