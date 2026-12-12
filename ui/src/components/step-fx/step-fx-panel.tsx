import {
  GROUP_IDS,
  STEP_COUNTS,
  STEP_FX_KINDS,
  STEP_FX_SPECS,
  STEP_RATES,
  type GroupId,
  type StepCount,
  type StepFx,
  type StepFxKind,
  type StepRate,
} from "@shared/contract";
import { patternBeats, stepAt, withStepCount } from "@shared/step-fx";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  clearSteps,
  isAmountKind,
  isOptionKind,
  newSeed,
  OPTION_DOES,
  paintedSteps,
  ROW_DOES,
  stepAmountModel,
  type StepAmountKind,
  type StepOptionKind,
} from "../../domain/step-fx-view";
import { useEngine } from "../../state/use-engine";
import { useParam } from "../../state/use-param";
import { useStepFxDraft } from "../../state/use-step-fx-draft";
import { Button } from "../controls/button";
import { Knob } from "../controls/knob";
import { Segmented } from "../controls/segmented";
import { Select } from "../controls/select";
import { NEW_PATTERN } from "./new-pattern";
import { ROW_GAP, ROW_HEIGHT, StepGrid, type Cursor } from "./step-grid";

const STEP_OPTIONS = STEP_COUNTS.map((n) => ({ value: n, label: String(n), ariaLabel: `${n} steps`, title: `A pattern of ${n} steps` }));
const RATE_OPTIONS = STEP_RATES.map((r) => ({ value: r, label: r, ariaLabel: `Each step a ${r} note` }));
const GROUP_LABELS: Record<GroupId, string> = { drums: "DRUMS", bass: "BASS", music: "MUSIC", vocal: "VOCAL", fx: "FX" };
const GROUP_OPTIONS = GROUP_IDS.map((g) => ({ value: g, label: GROUP_LABELS[g], title: `Create a pattern for a ${GROUP_LABELS[g].toLowerCase()} lane` }));
/** Each option row's segments, wide enough for its longest choice at 10 px. */
const OPTION_WIDTH: Record<StepOptionKind, number> = { repeat: 32, tape: 40, filter: 28, echo: 32 };
const pct = (v: number) => String(Math.round(v * 100));

/** Grid placement in Main's three columns: the names, the time, the settings. */
const at = (column: number, row: number): CSSProperties => ({ gridColumn: column, gridRow: row });

/** Main keeps these choices for the next New pattern while SINGLE replaces the panel. */
export function usePatternSettings() {
  const [group, setGroup] = useState<GroupId>("drums");
  const [density, setDensity] = useState(0.5);
  return { group, setGroup, density, setDensity };
}

/**
 * STEP FX panel on the incoming audio. It fills Main's grid around the spectrogram:
 * the pattern's controls right of the picture; under it each row's on and name, the steps on the
 * picture's columns, and the row's amount and option. Every row's settings show at once: each is a
 * host parameter. Only the playing step is amber.
 */
export function StepFxPanel({ fx: engineFx, settings }: { fx: StepFx; settings: ReturnType<typeof usePatternSettings> }) {
  const { send } = useEngine();
  const draft = useStepFxDraft(engineFx);
  const { fx } = draft;
  const [cursor, setCursor] = useState<Cursor>({ row: 0, step: 0 });
  const { group, setGroup, density, setDensity } = settings;
  const painted = paintedSteps(fx);
  const bars = patternBeats(fx) / 4;

  const newPattern = () => {
    draft.reset();
    void send({ type: "step.dice", seed: newSeed(), density, group });
  };

  return (
    <>
      <div style={at(3, 1)} className="flex flex-col gap-1" data-step-pattern>
        <div className="flex items-center gap-2">
          <Labelled label="STEPS">
            <Segmented ariaLabel="Steps" options={STEP_OPTIONS} value={fx.steps} onChange={(n: StepCount) => draft.commit((f) => withStepCount(f, n))} />
          </Labelled>
          <span className="ml-auto font-mono text-[10px] tracking-[0.14em] whitespace-nowrap text-[var(--muted)]" title="How long the pattern is: the picture above the grid spans it">
            {bars < 1 ? "½ BAR" : `${bars} ${bars > 1 ? "BARS" : "BAR"}`}
          </span>
        </div>
        <Labelled label="RATE">
          <Segmented ariaLabel="Rate" options={RATE_OPTIONS} value={fx.rate} segmentWidth={36} onChange={(rate: StepRate) => draft.commit((f) => ({ ...f, rate }))} />
        </Labelled>
        <Select label="PATTERN FOR" ariaLabel="Pattern for" title="What the track plays: a new pattern deals the effects that suit it" options={GROUP_OPTIONS} value={group} onChange={setGroup} />
        <div className="flex items-center gap-2">
          <Knob
            layout="inline"
            size={28}
            label="DENSITY"
            min={0}
            max={1}
            step={0.01}
            defaultValue={0.5}
            value={density}
            onChange={setDensity}
            format={pct}
            valueText={(v) => `${pct(v)} %`}
            hint="How many steps a new pattern paints"
          />
          {/* An icon, as the proposal draws it: its name and tooltip carry the direction's label, and the
              row keeps DENSITY and CLEAR beside it in the 240 px column. */}
          <Button
            variant="icon"
            size="sm"
            ariaLabel={NEW_PATTERN.label}
            title={`${NEW_PATTERN.label}: paint a new random pattern, as dense as DENSITY`}
            onClick={newPattern}
            className="ml-auto"
            data-new-pattern
          >
            <NEW_PATTERN.Icon size={14} />
          </Button>
          <Button
            size="xs"
            disabled={painted === 0}
            onClick={() => draft.commit(clearSteps)}
            ariaLabel={`Clear: ${painted} painted steps`}
            title={painted === 0 ? "No painted steps to clear" : `Clear the ${painted} painted steps of every row`}
            className="tracking-[0.06em]"
          >
            CLEAR
          </Button>
          <Button
            size="xs"
            disabled={painted === 0}
            onClick={() => draft.commit(clearSteps)}
            ariaLabel={`Clear: ${painted} painted steps`}
            title={painted === 0 ? "No painted steps to clear" : `Clear the ${painted} painted steps of every row`}
            className="tracking-[0.06em]"
          >
            CLEAR
          </Button>
        </div>
      </div>

      <RowLabels fx={fx} style={at(1, 2)} />
      <div style={at(2, 2)} className="relative min-w-0">
        <StepGrid fx={fx} cursor={cursor} onCursor={setCursor} change={draft.change} end={draft.end} commit={draft.commit} />
        <StepIndicator fx={fx} />
      </div>
      <RowSettings fx={fx} style={at(3, 2)} />
    </>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 font-mono text-[10px] tracking-[0.14em] text-[var(--muted)]">{label}</span>
      {children}
    </div>
  );
}

/** Each row's on/off and name, one button: the LED lights while the row plays its steps. */
function RowLabels({ fx, style }: { fx: StepFx; style: CSSProperties }) {
  const { send } = useEngine();
  return (
    <div role="group" aria-label="STEP FX rows on or off" className="flex flex-col" style={{ ...style, gap: ROW_GAP }}>
      {STEP_FX_KINDS.map((kind) => {
        const { label } = STEP_FX_SPECS[kind];
        const { on } = fx.rows[kind];
        return (
          <button
            key={kind}
            type="button"
            aria-pressed={on}
            aria-label={`${label} on`}
            data-param={`step.${kind}.on`}
            title={`${label}: ${ROW_DOES[kind]}. Click to turn it ${on ? "off" : "on"}; a row that is off keeps its steps, silent`}
            onClick={() => void send({ type: "param.set", id: `step.${kind}.on`, value: on ? 0 : 1 })}
            className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-[var(--stp-radius-sm)] px-1.5 font-mono text-[10px] tracking-[0.14em] outline-none hover:bg-[var(--surface-hover)] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[#F59E0B] ${
              on ? "text-[var(--muted)] hover:text-[var(--foreground)]" : "text-[var(--dfx-disabled)] hover:text-[var(--muted)]"
            }`}
            style={{ height: ROW_HEIGHT }}
          >
            <span aria-hidden="true" className={`block h-[5px] w-[5px] shrink-0 rounded-full ${on ? "bg-[var(--foreground)]" : "bg-[#3a3a42]"}`} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Each row's amount and option, on the row's line, right of the grid. */
function RowSettings({ fx, style }: { fx: StepFx; style: CSSProperties }) {
  return (
    <div role="group" aria-label="STEP FX row settings" className="flex flex-col" style={{ ...style, gap: ROW_GAP }}>
      {STEP_FX_KINDS.map((kind) => (
        <div key={kind} data-step-row={kind} className="grid shrink-0 grid-cols-[128px_1fr] items-center gap-2" style={{ height: ROW_HEIGHT }}>
          <div>{isAmountKind(kind) && <RowAmount kind={kind} on={fx.rows[kind].on} />}</div>
          <div className="flex justify-end">{isOptionKind(kind) && <RowOption kind={kind} value={fx.rows[kind].option} on={fx.rows[kind].on} />}</div>
        </div>
      ))}
    </div>
  );
}

const offText = (kind: StepFxKind) => `${STEP_FX_SPECS[kind].label} is off`;

function RowAmount({ kind, on }: { kind: StepAmountKind; on: boolean }) {
  const model = stepAmountModel(kind);
  const param = useParam(model.id);
  const ink = on ? "text-[var(--foreground)]" : "text-[var(--dfx-disabled)]";
  return (
    <div className="flex items-center justify-end gap-1.5">
      <span className="truncate font-mono text-[10px] tracking-[0.06em] text-[var(--muted)]">{model.label}</span>
      <Knob
        layout="bare"
        size={20}
        label={`${STEP_FX_SPECS[kind].label} ${model.label}`}
        min={0}
        max={1}
        step={0.01}
        defaultValue={model.defaultValue}
        // The dial is too small for its number: the value sits beside it.
        format={() => ""}
        valueText={(v) => `${pct(v)} %`}
        hint={model.hint}
        inactive={on ? undefined : offText(kind)}
        param={model.id}
        {...param}
      />
      <span className={`w-9 shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums ${ink}`}>{pct(param.value)} %</span>
    </div>
  );
}

function RowOption({ kind, value, on }: { kind: StepOptionKind; value: number; on: boolean }) {
  const { send } = useEngine();
  const spec = STEP_FX_SPECS[kind];
  return (
    <Segmented
      height={20}
      ariaLabel={`${spec.label} ${spec.optionLabel ?? ""}`.trimEnd()}
      options={spec.options.map((o, i) => ({ value: i, label: o, title: `${spec.optionLabel}: ${OPTION_DOES[kind][i]}` }))}
      value={value}
      segmentWidth={OPTION_WIDTH[kind]}
      onChange={(option: number) => void send({ type: "param.set", id: `step.${kind}.option`, value: option })}
      inactive={on ? undefined : offText(kind)}
      param={`step.${kind}.option`}
    />
  );
}

/** An amber column over the step the transport plays, during playback. */
function StepIndicator({ fx }: { fx: StepFx }) {
  const { frames } = useEngine();
  const ref = useRef<HTMLDivElement>(null);
  const { steps, rate } = fx;
  useEffect(() => {
    let shown = NaN;
    return frames.add((ppq, playing) => {
      const el = ref.current;
      if (!el) return;
      const step = playing ? stepAt({ steps, rate }, ppq) : -1;
      if (step === shown) return;
      shown = step;
      el.style.display = step < 0 ? "none" : "block";
      el.style.left = `${(step / steps) * 100}%`;
    });
  }, [frames, steps, rate]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-step-indicator
      className="pointer-events-none absolute top-0 bottom-0"
      style={{ display: "none", width: `${100 / steps}%`, background: "rgba(245,158,11,.1)", boxShadow: "inset 0 2px 0 var(--accent)" }}
    />
  );
}
