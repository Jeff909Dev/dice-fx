import type { EngineState } from "@shared/contract";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { connectEngine, type HostWindow } from "../bridge/connect";
import type { Engine, Send } from "../bridge/types";
import { createTransportClock, createTransportReadout, type Clock, type TransportReadout } from "../transport/clock";
import { createFrameLoop, type FrameLoop } from "../transport/frame-loop";
import { createLevelFeed, type LevelFeed } from "../transport/meter";
import { createSpectrumFeed, levelsOf, type SpectrumFeed } from "../transport/spectrum";

export type EngineView = {
  kind: Engine["kind"] | null;
  state: EngineState | null;
  clock: Clock;
  frames: FrameLoop;
  /** The header's play state, BPM and clock source, from TransportTick. */
  readout: TransportReadout;
  /** The footer's in and out meters, from each SpectrumFrame. */
  levels: LevelFeed;
  /** Each SpectrumFrame, for the spectrogram and the waveform strip. */
  spectrum: SpectrumFeed;
  send: Send;
};

const NOT_CONNECTED = { ok: false, error: "The engine is not connected yet" } as const;

/**
 * The C++ engine owns the state; this hook only mirrors it. `dfx_state` becomes React state;
 * `dfx_transport` goes straight into the clock and the readout, and `dfx_spectrum` into the
 * spectrum and level feeds (30 Hz of re-renders would be wasted: the playheads paint every frame,
 * the meters and the spectrogram draw themselves, and the header changes only when the readout does).
 */
export function useEngineConnection(win: HostWindow): EngineView {
  const [state, setState] = useState<EngineState | null>(null);
  const [kind, setKind] = useState<Engine["kind"] | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const clock = useMemo(() => createTransportClock(), []);
  const frames = useMemo(() => createFrameLoop(clock), [clock]);
  const readout = useMemo(() => createTransportReadout(), []);
  const levels = useMemo(() => createLevelFeed(), []);
  const spectrum = useMemo(() => createSpectrumFeed(), []);

  useEffect(() => {
    let disposed = false;
    let engine: Engine | null = null;
    void connectEngine(win).then((connected) => {
      if (disposed) {
        connected.dispose();
        return;
      }
      engine = connected;
      engineRef.current = connected;
      connected.on("state", setState);
      connected.on("transport", (tick) => {
        clock.update(tick, performance.now());
        readout.update(tick);
      });
      connected.on("spectrum", (frame) => {
        const now = performance.now();
        spectrum.update(frame, now);
        levels.update(levelsOf(frame), now);
      });
      setKind(connected.kind);
      void connected.send({ type: "ui.ready" });
    });
    return () => {
      disposed = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, [win, clock, readout, levels, spectrum]);

  const send = useMemo<Send>(() => (cmd) => engineRef.current?.send(cmd) ?? Promise.resolve(NOT_CONNECTED), []);

  return { kind, state, clock, frames, readout, levels, spectrum, send };
}

export const EngineContext = createContext<EngineView | null>(null);

export function useEngine(): EngineView {
  const view = useContext(EngineContext);
  if (!view) throw new Error("useEngine outside <EngineContext>");
  return view;
}
