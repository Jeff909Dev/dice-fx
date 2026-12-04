import type { EngineState, TransportTick } from "@shared/contract";

/**
 * Two-layer playhead: the 30 Hz
 * `dfx_transport` tick only corrects a sync reference; the RAF loop is the only thing that
 * interpolates from it. Never two interpolators. Each tick feeds the transport's clock, in beats,
 * and the header's transport readout.
 */
export type ClockSync = {
  /** Beats. */
  value: number;
  /** How far it moves per millisecond while it plays. */
  perMs: number;
  playing: boolean;
  /** performance.now() when the tick arrived. */
  at: number;
};

/** If ticks stop (editor hidden, engine stalled) the playhead stops instead of running away. */
export const MAX_EXTRAPOLATION_MS = 250;
/** A backward correction smaller than this is jitter: hold instead of stepping back. */
export const JITTER_BEATS = 0.1;

export function predict(sync: ClockSync, now: number): number {
  if (!sync.playing) return sync.value;
  const elapsed = Math.min(Math.max(0, now - sync.at), MAX_EXTRAPOLATION_MS);
  return sync.value + elapsed * sync.perMs;
}

export type Clock = {
  readonly sync: ClockSync;
  update(tick: TransportTick, now: number): void;
  /** Interpolated value for the frame at `now`; monotonic except for real jumps (seek, loop, restart). */
  at(now: number): number;
  subscribe(fn: () => void): () => void;
};

type Reading = Omit<ClockSync, "at">;

function createClock(read: (tick: TransportTick) => Reading, jitter: number): Clock {
  let sync: ClockSync = { value: 0, perMs: 0, playing: false, at: 0 };
  let shown = 0;
  const listeners = new Set<() => void>();

  return {
    get sync() {
      return sync;
    },
    update(tick, now) {
      const next = read(tick);
      // Painters need a frame when play flips, or when a stopped clock moves (a seek).
      const changed = next.playing !== sync.playing || (!next.playing && next.value !== sync.value);
      sync = { ...next, at: now };
      if (changed) listeners.forEach((fn) => fn());
    },
    at(now) {
      const predicted = predict(sync, now);
      if (sync.playing && predicted < shown && shown - predicted < jitter) return shown;
      shown = predicted;
      return predicted;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The host's or the internal transport, in beats at the tick's tempo. */
export const createTransportClock = (): Clock => createClock((t) => ({ value: t.ppq, perMs: t.bpm / 60_000, playing: t.playing }), JITTER_BEATS);

/** What the header says about the transport: Play or Stop, the LED, the BPM and HOST or INT. */
export type TransportReading = EngineState["transport"];

export type TransportReadout = {
  update(tick: TransportTick): void;
  /** The last tick's, the same object until it changes; `fallback` until the first tick. */
  read(fallback: TransportReading): TransportReading;
  /** Called when the play state, the BPM or the clock source changes. */
  subscribe(fn: () => void): () => void;
};

/**
 * The header's transport comes from the tick, which the engine sends at 30 Hz from what the audio
 * thread plays. EngineState.transport goes out only when something else changes the state, so it
 * can still say stopped while the audio plays; the header reads it only until the first tick.
 */
export function createTransportReadout(): TransportReadout {
  let reading: TransportReading | null = null;
  const listeners = new Set<() => void>();
  return {
    update({ source, bpm, playing }) {
      if (reading?.source === source && reading.bpm === bpm && reading.playing === playing) return;
      reading = { source, bpm, playing };
      listeners.forEach((fn) => fn());
    },
    read: (fallback) => reading ?? fallback,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Where `ppq` is in a span of `beats` beats anchored to ppq 0, as a fraction 0..1. */
export function spanPhase(ppq: number, beats: number): number {
  if (beats <= 0) return 0;
  const beat = ((ppq % beats) + beats) % beats;
  return beat / beats;
}
