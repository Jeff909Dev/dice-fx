import type { SpectrumFrame, SpectrumSide } from "@shared/contract";
import { levelDb } from "@shared/meter";
import type { Level, Levels } from "./meter";

/** A side's meter level: the peak of its column and its RMS, in dBFS (levelDb). */
export const levelOf = (side: SpectrumSide): Level => ({ peak: levelDb(Math.max(-side.min, side.max)), rms: levelDb(side.rms) });

/** The footer's two meters from one frame. */
export const levelsOf = (frame: SpectrumFrame): Levels => ({ input: levelOf(frame.input), output: levelOf(frame.output) });

export type SpectrumFeed = {
  /** A frame arrived at `now` (performance.now()). */
  update(frame: SpectrumFrame, now: number): void;
  /** The spectrogram and the waveform strip listen here, never through React state: 30 re-renders a second would be wasted. */
  subscribe(fn: (frame: SpectrumFrame, now: number) => void): () => void;
};

export function createSpectrumFeed(): SpectrumFeed {
  const listeners = new Set<(frame: SpectrumFrame, now: number) => void>();
  return {
    update(frame, now) {
      listeners.forEach((fn) => fn(frame, now));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
