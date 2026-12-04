import type { Clock } from "./clock";

/** `value`: the clock's interpolated position, beats or seconds. */
export type FrameCallback = (value: number, playing: boolean) => void;

export type FrameLoop = {
  /** Registers a painter and paints it once right away. */
  add(cb: FrameCallback): () => void;
};

/**
 * One requestAnimationFrame loop per clock for every playhead it drives. It
 * runs only while its clock plays (Stepista's open debt was a RAF that spun
 * while stopped) and paints one extra frame whenever the clock says
 * something changed.
 */
export function createFrameLoop(clock: Clock): FrameLoop {
  const painters = new Set<FrameCallback>();
  let raf = 0;

  const frame = () => {
    raf = 0;
    const value = clock.at(performance.now());
    const playing = clock.sync.playing;
    painters.forEach((paint) => paint(value, playing));
    if (playing && painters.size > 0) raf = requestAnimationFrame(frame);
  };

  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  clock.subscribe(kick);

  return {
    add(cb) {
      painters.add(cb);
      cb(clock.at(performance.now()), clock.sync.playing);
      kick();
      return () => painters.delete(cb);
    },
  };
}
