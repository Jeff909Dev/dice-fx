import { OUTPUT_DB, PARAM_BY_ID, type EngineState } from "@shared/contract";
import { PRODUCT_NAME } from "../domain/product";
import { useParam } from "../state/use-param";
import { Knob } from "./controls/knob";
import { Meter } from "./meter";

const signed = (v: number, digits: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`;

/** MIX, OUTPUT and the in and out meters: what the whole plugin plays, in either mode. */
export function Footer({ state }: { state: EngineState }) {
  const mix = useParam("mix");
  const output = useParam("output");
  const bypassed = state.global.bypass ? "BYPASS is on: the track plays as it comes in" : undefined;
  return (
    <footer
      role="group"
      aria-label="Output"
      className="relative z-10 flex h-12 shrink-0 items-center gap-6 px-4"
      style={{ backgroundImage: "var(--dfx-header-grad)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.06), 0 -1px 0 #000" }}
    >
      <Knob
        layout="inline"
        size={32}
        label="MIX"
        min={0}
        max={1}
        step={0.01}
        defaultValue={PARAM_BY_ID.get("mix")?.default ?? 1}
        format={(v) => `${Math.round(v * 100)}`}
        valueText={(v) => `${Math.round(v * 100)} %`}
        hint={`Dry and wet: 0 % is the track as it comes in, 100 % all ${PRODUCT_NAME}`}
        inactive={bypassed}
        param="mix"
        {...mix}
      />
      <Knob
        layout="inline"
        size={32}
        label="OUTPUT"
        min={OUTPUT_DB.min}
        max={OUTPUT_DB.max}
        step={0.1}
        defaultValue={0}
        format={(v) => signed(v, 1)}
        valueText={(v) => `${signed(v, 1)} dB`}
        hint={`${PRODUCT_NAME}'s output level, after MIX`}
        inactive={bypassed}
        param="output"
        {...output}
      />
      <div className="ml-auto flex items-center gap-4">
        <Meter side="input" />
        <Meter side="output" />
      </div>
    </footer>
  );
}
