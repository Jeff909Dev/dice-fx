import { SINGLE_FX_KINDS, SINGLE_FX_SPECS, type SingleFx, type SingleFxKind } from "@shared/contract";
import { Fragment } from "react";
import { CHAIN_KNOBS, KIND_DOES, type KnobModel } from "../../domain/single-fx";
import { useEngine } from "../../state/use-engine";
import { useParam } from "../../state/use-param";
import { Knob } from "../controls/knob";
import { Toggle } from "../controls/toggle";

/** The main knob and the modifiers, in px: both on the 4 px grid, the modifiers big enough to show their value. */
const MAIN_SIZE = 56;
const MODIFIER_SIZE = 40;

/**
 * SINGLE: seven effects in series, left to right in the order the sound goes through
 * them. Each effect is a unit: its name on its on/off, its main knob, and its two modifiers. An
 * effect that is off dims and keeps every control turning.
 */
export function SingleChain({ single, className = "" }: { single: SingleFx; className?: string }) {
  return (
    <section aria-label="SINGLE: the effect chain, left to right" data-single-chain className={`flex min-w-0 items-stretch ${className}`}>
      {SINGLE_FX_KINDS.map((kind, i) => (
        <Fragment key={kind}>
          {i > 0 && <Link />}
          <FxUnit kind={kind} on={single[kind].on} />
        </Fragment>
      ))}
    </section>
  );
}

/** The sound going on to the next effect: a short line and a notch at the unit's knob, the chain's direction. */
function Link() {
  return (
    <div aria-hidden="true" className="relative w-2 shrink-0">
      <div className="absolute right-0 left-0 h-px bg-[var(--border)]" style={{ top: 8 + 24 + 8 + MAIN_SIZE / 2 }} />
    </div>
  );
}

function FxUnit({ kind, on }: { kind: SingleFxKind; on: boolean }) {
  const { send } = useEngine();
  const { label } = SINGLE_FX_SPECS[kind];
  const knobs = CHAIN_KNOBS[kind];
  const off = on ? undefined : `${label} is off: its knobs keep their place and turn`;
  return (
    <div
      role="group"
      aria-label={label}
      data-fx-unit={kind}
      data-on={on || undefined}
      className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-[var(--stp-radius-lg)] px-2 py-2"
      style={{ backgroundImage: on ? "var(--stp-panel-grad)" : "none", boxShadow: on ? "var(--stp-relief-up)" : "inset 0 0 0 1px var(--border)" }}
    >
      <Toggle
        on={on}
        onChange={(next) => void send({ type: "param.set", id: `${kind}.on`, value: Number(next) })}
        label={label}
        ariaLabel={`${label} on`}
        title={`${label}: ${KIND_DOES[kind]}. Click to turn it ${on ? "off" : "on"}`}
        className="w-full justify-center"
        param={`${kind}.on`}
      />
      <ChainKnob model={knobs.amount} size={MAIN_SIZE} inactive={off} />
      <div className="flex items-start gap-2">
        <ChainKnob model={knobs.a} size={MODIFIER_SIZE} inactive={off} />
        <ChainKnob model={knobs.b} size={MODIFIER_SIZE} inactive={off} />
      </div>
    </div>
  );
}

/** A knob of the chain: a host parameter, so a drag is one gesture in the host's automation. */
function ChainKnob({ model, size, inactive }: { model: KnobModel; size: number; inactive: string | undefined }) {
  const param = useParam(model.id);
  return (
    <Knob
      size={size}
      layout={size === MAIN_SIZE ? "bare" : "stack"}
      label={model.label}
      ariaLabel={model.name}
      min={model.min}
      max={model.max}
      step={model.step}
      bipolar={model.bipolar}
      defaultValue={model.defaultValue}
      format={model.dial}
      valueText={model.text}
      hint={model.hint}
      inactive={inactive}
      param={model.id}
      {...param}
    />
  );
}
