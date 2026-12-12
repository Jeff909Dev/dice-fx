import { INTERNAL_BPM, MODE_LABELS, MODES, PARAM_BY_ID, type EngineState } from "@shared/contract";
import { PRESETS } from "@shared/presets";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { buildLabel, type BuildId } from "../domain/build";
import { PRODUCT_NAME } from "../domain/product";
import { useEngine } from "../state/use-engine";
import { Button } from "./controls/button";
import { Knob } from "./controls/knob";
import { Segmented } from "./controls/segmented";
import { Select } from "./controls/select";
import { Toggle } from "./controls/toggle";
import { DiceFxMark } from "./dice-fx-mark";
import { IconPlay, IconStop } from "./icons";

const MODE_OPTIONS = [
  ...MODES.map((m) => ({
    value: m,
    label: MODE_LABELS[m],
    title: m === "single" ? "SINGLE: the effects in series, PITCH to VERB" : "STEP FX: the step grid on the incoming audio, in time with the song",
  })),
  { value: "build" as const, label: MODE_LABELS.build, ariaLabel: PARAM_BY_ID.get("build.on")!.name, param: "build.on", title: "Build a transition with the sampler, BUILD and the levers" },
];

/** The preset menu: each factory preset, the loaded one marked "*" once a knob moved it. */
function presetOptions(preset: EngineState["preset"]) {
  return PRESETS.map((p) => ({ value: p.name, label: p.name === preset.name && preset.modified ? `${p.name} *` : p.name, title: p.description }));
}

export function Header({ state, build }: { state: EngineState; build: BuildId }) {
  const { send } = useEngine();
  return (
    <header
      className="relative z-10 flex h-11 shrink-0 items-center gap-2 px-3 min-[1040px]:gap-3 min-[1080px]:gap-4 min-[1080px]:px-4"
      style={{ backgroundImage: "var(--dfx-header-grad)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.06), 0 1px 0 #000" }}
    >
      {/* The build id shows beside the name from 1000 px and is the logo's tooltip at any width. */}
      <div className="flex min-w-0 items-center gap-2 whitespace-nowrap" title={`${PRODUCT_NAME} ${buildLabel(build)}`}>
        <DiceFxMark size={20} className="shrink-0 text-[var(--accent)]" />
        <span className="shrink-0 text-[14px] font-bold tracking-[0.04em] text-[var(--foreground)]">{PRODUCT_NAME.toUpperCase()}</span>
        <span data-build className="hidden min-w-0 truncate font-mono text-[10px] text-[var(--muted-foreground)] min-[1000px]:block">
          {buildLabel(build)}
        </span>
      </div>

      <Segmented<EngineState["mode"]>
        ariaLabel={PARAM_BY_ID.get("mode")!.name}
        options={MODE_OPTIONS}
        value={state.mode}
        onChange={(mode) => {
          void send({ type: "param.set", id: "build.on", value: Number(mode === "build") });
          if (mode !== "build") void send({ type: "param.set", id: "mode", value: MODES.indexOf(mode) });
        }}
        segmentWidth="auto"
        param="mode"
      />

      <Select
        label="PRESET"
        ariaLabel="Preset"
        title="Load a factory preset: it sets the whole SINGLE chain"
        className="w-[176px] min-[1060px]:w-[188px]"
        options={presetOptions(state.preset)}
        value={state.preset.name}
        onChange={(name) => void send({ type: "preset.load", name })}
      />

      <div className="ml-auto flex items-center gap-3">
        <TransportReadout state={state} />
        <Toggle
          height={28}
          label="BYPASS"
          ariaLabel="Bypass: the input passes as it is"
          title="Bypass: the track plays as it comes in, in time with the rest of the song"
          on={state.global.bypass}
          onChange={(on) => void send({ type: "param.set", id: "bypass", value: Number(on) })}
          param="bypass"
        />
      </div>
    </header>
  );
}

/**
 * BPM, play state and bar.beat, synchronized to transport. The position is written straight
 * into the DOM by the frame loop; the rest is the last tick's. On the internal clock (the
 * Standalone, or a host without a playhead) its play button and BPM knob drive it.
 */
function TransportReadout({ state }: { state: EngineState }) {
  const { send, frames, readout } = useEngine();
  const positionRef = useRef<HTMLSpanElement>(null);
  const transport = useSyncExternalStore(readout.subscribe, () => readout.read(state.transport));
  const internal = transport.source === "internal";

  useEffect(
    () =>
      frames.add((ppq) => {
        const el = positionRef.current;
        if (!el) return;
        const beat = Math.max(0, ppq);
        const text = `${Math.floor(beat / 4) + 1}.${Math.floor(beat % 4) + 1}`;
        if (el.textContent !== text) el.textContent = text;
      }),
    [frames],
  );

  return (
    <div className="flex items-center gap-2">
      {internal && (
        <>
          <Button
            variant="icon"
            size="sm"
            ariaLabel={transport.playing ? "Stop" : "Play"}
            title={transport.playing ? `Stop ${PRODUCT_NAME}'s own clock` : `Play on ${PRODUCT_NAME}'s own clock: no DAW is playing it`}
            ariaPressed={transport.playing}
            onClick={() => void send({ type: "transport.setPlaying", playing: !transport.playing })}
          >
            {transport.playing ? <IconStop size={12} /> : <IconPlay size={12} />}
          </Button>
          <InternalBpm value={state.internalBpm} />
        </>
      )}
      <div
        className="flex h-7 items-center gap-2 rounded-[var(--stp-radius-sm)] px-2.5 font-mono"
        style={{ background: "var(--display)", boxShadow: "var(--stp-relief-down)" }}
        aria-label={`${transport.bpm.toFixed(1)} BPM, ${transport.playing ? "playing" : "stopped"}, ${internal ? "internal" : "host"} clock`}
      >
        {/* Stepista's PLAYING LED: amber is "the playhead while it plays", so it lights only then. */}
        <span aria-hidden="true" className={`h-[5px] w-[5px] rounded-full ${transport.playing ? "bg-[var(--accent)]" : "bg-[#2c2c31]"}`} />
        <span className="text-[12px] font-semibold tabular-nums text-[var(--foreground)]">{transport.bpm.toFixed(1)}</span>
        <span className="text-[10px] tracking-[0.14em] text-[var(--muted)]">BPM</span>
        <span ref={positionRef} className="w-8 text-right text-[11px] tabular-nums text-[var(--muted)]">
          1.1
        </span>
        <span className="text-[10px] tracking-[0.14em] text-[var(--muted-foreground)]">{internal ? "INT" : "HOST"}</span>
      </div>
    </div>
  );
}

/** The internal clock's tempo: not a host parameter, so it sends transport.setBpm, coalesced like a knob. */
function InternalBpm({ value }: { value: number }) {
  const { send } = useEngine();
  const pending = useRef<number | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const onChange = (bpm: number) => {
    pending.current = bpm;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (pending.current !== null) void send({ type: "transport.setBpm", bpm: pending.current });
      pending.current = null;
    });
  };
  return (
    <Knob
      layout="bare"
      size={28}
      label="TEMPO"
      min={INTERNAL_BPM.min}
      max={INTERNAL_BPM.max}
      step={1}
      defaultValue={INTERNAL_BPM.default}
      value={value}
      onChange={onChange}
      format={(v) => String(Math.round(v))}
      valueText={(v) => `${Math.round(v)} BPM`}
      hint={`The tempo of ${PRODUCT_NAME}'s own clock, when no DAW gives one`}
    />
  );
}

