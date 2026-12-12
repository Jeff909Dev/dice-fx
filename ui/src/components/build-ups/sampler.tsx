import { COLOR_TYPES, PAD_IDS, PARAM_BY_ID, ROLL_RATES, type Bank, type BuildState, type Pad } from "@shared/contract";
import { useEngine } from "../../state/use-engine";
import { useParam } from "../../state/use-param";
import { Knob } from "../controls/knob";
import { Select } from "../controls/select";
import { Momentary } from "./momentary";

const TAGS: Record<Bank["kind"], string> = {
  classic: "bg-[var(--foreground)] text-[var(--background)]",
  basic: "border border-[#52525b] text-[var(--muted)]",
  complex: "border border-dashed border-[var(--muted)]",
};

function meta(bank: Bank, pad: Pad) {
  if (bank.source === "user" && !pad.loaded) return "MISSING";
  return pad.bpm !== null ? `SYNC ${pad.bpm}` : `${pad.seconds.toFixed(2)} s`;
}

function BankDisplay({ build, bank }: { build: BuildState; bank: Bank }) {
  return (
    <div className="build-well flex flex-1 flex-col justify-between px-2 py-1">
      <div className="flex h-5 items-center gap-1">
        <span className="shrink-0 font-mono text-[var(--muted)]">{`${String(build.bankIndex + 1).padStart(2, "0")}/${build.banks.length}`}</span>
        <span className="truncate text-[12px] leading-4 font-bold" title={bank.name}>{bank.name}</span>
        <span className={`ml-auto grid h-4 shrink-0 place-items-center rounded-[2px] px-1 font-bold tracking-wider ${TAGS[bank.kind]}`}>{bank.kind.toUpperCase()}</span>
      </div>
      {bank.pads.map((pad, i) => (
        <div key={PAD_IDS[i]} className="flex h-4 items-center gap-1.5">
          <span className={`grid size-4 shrink-0 place-items-center rounded-[2px] font-mono ${build.pads[i] ? TAGS.classic : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>
            {PAD_IDS[i]!.toUpperCase()}
          </span>
          <span className="truncate text-[11px] leading-4 font-semibold" title={pad.name}>{pad.name}</span>
          <span className="ml-auto shrink-0 font-mono whitespace-nowrap text-[var(--muted)]">{meta(bank, pad)}</span>
        </div>
      ))}
    </div>
  );
}

function BankControls({ build }: { build: BuildState }) {
  const { send } = useEngine();
  const bank = build.banks[build.bankIndex]!;
  const count = build.banks.length;
  const name = PARAM_BY_ID.get("sampler.bank")!.name;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <BankDisplay build={build} bank={bank} />
      <div className="flex items-center gap-1">
        <span className="build-label">Sample trigger</span>
        <span className="build-label ml-auto">{name}</span>
        {[-1, 1].map((delta) => {
          const title = delta < 0 ? "Previous bank" : "Next bank";
          return (
            <button
              key={delta}
              type="button"
              className="build-button h-5 w-6 text-[16px]"
              aria-label={name}
              aria-description={title}
              title={title}
              data-param="sampler.bank"
              onClick={() => void send({ type: "param.set", id: "sampler.bank", value: (build.bankIndex + count + delta) % count })}
            >
              {delta < 0 ? "‹" : "›"}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {PAD_IDS.map((pad, i) => (
          <Momentary key={pad} id={`sampler.pad.${pad}`} pressed={build.pads[i]!} title={bank.pads[i]!.name} className="trigger-pad">
            {pad.toUpperCase()}
          </Momentary>
        ))}
      </div>
    </div>
  );
}

const colorOptions = COLOR_TYPES.map((label) => ({ label, value: label }));
const db = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} dB`;
const colorText = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`;

function SamplerKnobs({ colorType }: { colorType: number }) {
  const { send } = useEngine();
  const color = useParam("sampler.color");
  const volume = useParam("sampler.volume");
  const colorSpec = PARAM_BY_ID.get("sampler.color")!;
  const volumeSpec = PARAM_BY_ID.get("sampler.volume")!;
  const type = PARAM_BY_ID.get("sampler.colorType")!;
  if (colorSpec.type !== "float" || volumeSpec.type !== "float") throw new Error("Expected continuous sampler parameters");
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="flex flex-col items-center gap-1">
        <Knob
          {...color}
          param={colorSpec.id}
          label={colorSpec.name}
          size={40}
          bipolar
          min={colorSpec.min}
          max={colorSpec.max}
          defaultValue={colorSpec.default}
          format={colorText}
        />
        <Select
          height={20}
          className="w-full"
          param={type.id}
          ariaLabel={type.name}
          title={`${type.name}: ${COLOR_TYPES[colorType]}`}
          options={colorOptions}
          value={COLOR_TYPES[colorType]!}
          onChange={(choice) => void send({ type: "param.set", id: type.id, value: COLOR_TYPES.indexOf(choice) })}
        />
      </div>
      <div className="flex flex-col items-center gap-1">
        <Knob
          {...volume}
          param={volumeSpec.id}
          label="Volume"
          ariaLabel={volumeSpec.name}
          size={40}
          min={volumeSpec.min}
          max={volumeSpec.max}
          step={0.1}
          defaultValue={volumeSpec.default}
          format={(x) => x.toFixed(1)}
          valueText={db}
        />
        <span className="grid h-5 place-items-center font-mono">{db(volume.value)}</span>
      </div>
    </div>
  );
}

export function Sampler({ build }: { build: BuildState }) {
  return (
    <section aria-label="Sampler" className="grid grid-cols-[minmax(0,1fr)_152px] gap-2">
      <BankControls build={build} />
      <div className="flex flex-col justify-between">
        <span className="build-label">{PARAM_BY_ID.get("sampler.roll")!.name} · beats</span>
        <div className="grid grid-cols-5 gap-1">
          {ROLL_RATES.slice(1).map((rate, i) => (
            <Momentary key={rate} id="sampler.roll" value={i + 1} pressed={build.roll === i + 1} title={`${rate} beats`} className="h-7 font-mono">
              {rate}
            </Momentary>
          ))}
        </div>
        <SamplerKnobs colorType={build.colorType} />
      </div>
    </section>
  );
}
