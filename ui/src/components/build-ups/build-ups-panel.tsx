import { buildMacro } from "@shared/build";
import { BUILD_LENGTHS, LEVER_TYPES, PARAM_BY_ID, ROLL_RATES, SINGLE_FX_SPECS, type BuildState } from "@shared/contract";
import { useEffect, useRef } from "react";
import { useEngine } from "../../state/use-engine";
import { useParam } from "../../state/use-param";
import { Fader } from "../controls/fader";
import { Segmented } from "../controls/segmented";
import { Select } from "../controls/select";
import { Momentary } from "./momentary";
import { Sampler } from "./sampler";
import "./build-ups.css";

const amountSpec = PARAM_BY_ID.get("build.amount")!;
const lengths = BUILD_LENGTHS.map((label, value) => ({ label, value, title: `${label} bars` }));
const types = LEVER_TYPES.map((label) => ({ label, value: label }));
const percent = (x: number) => `${Math.round(100 * x)} %`;

/** Read the tick itself, including negative count-in positions, on the shared frame loop. */
export function BuildBar({ length }: { length: number }) {
  const { frames, clock } = useEngine();
  const ref = useRef<HTMLSpanElement>(null);
  const bars = Number(BUILD_LENGTHS[length]);
  useEffect(() => frames.add(() => {
    const bar = ((Math.floor(clock.sync.value / 4) % bars) + bars) % bars + 1;
    const text = `${amountSpec.name} · BAR ${bar} / ${bars}`;
    if (ref.current && ref.current.textContent !== text) ref.current.textContent = text;
  }), [bars, clock, frames]);
  return <span ref={ref} className="pointer-events-none relative col-start-2 row-start-1 m-1 self-start justify-self-end rounded-[2px] bg-[var(--display)] px-1 font-mono text-[10px] leading-[14px] text-[var(--muted)]" />;
}

function MacroMeters({ amount, dropped }: { amount: number; dropped: boolean }) {
  const m = buildMacro(amount);
  const meters = [
    { label: SINGLE_FX_SPECS.filter.label, level: m.filter, text: `HP ${Math.round(20 * 100 ** m.filter)} Hz` },
    { label: "NOISE", level: m.noise, text: percent(m.noise) },
    { label: "ROLL", level: m.roll, text: m.roll ? `1/${4 * m.cycles}` : ROLL_RATES[0] },
    { label: SINGLE_FX_SPECS.verb.label, level: m.verb, text: percent(m.verb) },
    { label: SINGLE_FX_SPECS.pitch.label, level: m.pitch / 12, text: `+${Number(m.pitch.toFixed(2))} st` },
  ];
  return (
    <div className="flex flex-1 flex-col justify-between">
      {dropped && (
        <div role="status" className="build-well p-1 text-center">
          <strong className="tracking-widest">DROPPED</strong>
          <div className="text-[var(--muted)]">pull BUILD under 5 % to re-arm</div>
        </div>
      )}
      {meters.map(({ label, level, text }) => (
        <div key={label} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={1} aria-valuenow={dropped ? 0 : level}
          aria-valuetext={dropped ? "Muted" : text} className={dropped ? "text-[var(--dfx-disabled)]" : ""}>
          <div className="flex justify-between">
            <span className={dropped ? "tracking-widest" : "build-label"}>{label}</span>
            <span className="font-mono">{text}</span>
          </div>
          <div className="build-well mt-0.5 h-1.5 p-px">
            <div className="h-full rounded-[1px] bg-current" style={{ width: `${100 * level}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Build({ build }: { build: BuildState }) {
  const { send } = useEngine();
  const amount = useParam("build.amount");
  if (amountSpec.type !== "float") throw new Error("Expected continuous BUILD");
  return (
    <section aria-label={amountSpec.name} className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <span className="build-label mr-auto">{amountSpec.name}</span>
        <Segmented
          param="build.length"
          ariaLabel={PARAM_BY_ID.get("build.length")!.name}
          options={lengths}
          value={build.length}
          segmentWidth={24}
          height={20}
          onChange={(value) => void send({ type: "param.set", id: "build.length", value })}
        />
        <span className="build-label">bars</span>
      </div>
      <div className="flex flex-1 gap-2">
        <div className="flex w-12 flex-col items-center gap-1">
          <Fader
            {...amount}
            param={amountSpec.id}
            label={amountSpec.name}
            min={amountSpec.min}
            max={amountSpec.max}
            defaultValue={amountSpec.default}
            valueText={percent(amount.value)}
          />
          <span className="flex h-5 shrink-0 items-baseline gap-0.5 text-[18px] leading-5 font-bold tabular-nums">
            {Math.round(100 * amount.value)}<span className="text-[11px] text-[var(--muted)]">%</span>
          </span>
        </div>
        <MacroMeters amount={amount.value} dropped={build.dropped} />
      </div>
    </section>
  );
}

function LeverFx({ build }: { build: BuildState }) {
  const { send } = useEngine();
  return (
    <section aria-label="Lever FX and drop" className="flex flex-col justify-between">
      <span className="build-label">Lever FX</span>
      <div className="grid grid-cols-3 gap-2">
        {([1, 2, 3] as const).map((n) => {
          const lever = build.levers[n - 1]!;
          const type = PARAM_BY_ID.get(`build.lever${n}.type`)!;
          const latch = PARAM_BY_ID.get(`build.lever${n}.on`)!;
          const current = LEVER_TYPES[lever.type]!;
          return (
            <div key={n} className="flex min-w-0 flex-col items-center gap-1">
              <Select
                param={type.id}
                ariaLabel={type.name}
                title={`${type.name}: ${current}`}
                height={20}
                className="w-full"
                options={types}
                value={current}
                onChange={(choice) => void send({ type: "param.set", id: type.id, value: LEVER_TYPES.indexOf(choice) })}
              />
              <span className="build-label">Hold</span>
              <button
                type="button"
                className="build-button lever"
                aria-label={latch.name}
                aria-pressed={lever.on}
                data-param={latch.id}
                title={`${latch.name}: ${current}`}
                onClick={() => void send({ type: "param.set", id: latch.id, value: Number(!lever.on) })}
              />
              <span className="build-label">On</span>
            </div>
          );
        })}
      </div>
      <Momentary id="build.drop" pressed={build.drop} title="Drop on the next phrase and trigger pad D" className="drop flex items-center justify-center gap-3">
        {PARAM_BY_ID.get("build.drop")!.name}
        <span className="text-[10px] font-semibold tracking-wider">ON THE 1 · PAD D</span>
      </Momentary>
    </section>
  );
}

export function BuildUpsPanel({ build }: { build: BuildState }) {
  return (
    <div className="build-panels">
      <Sampler build={build} />
      <Build build={build} />
      <LeverFx build={build} />
    </div>
  );
}
