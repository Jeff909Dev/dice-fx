import { LEVEL_FLOOR_DB, SPECTRUM_BANDS } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { createSpectrumFeed, levelsOf } from "./spectrum";

const side = (min: number, max: number, rms: number) => ({ bands: Array<number>(SPECTRUM_BANDS).fill(-90), min, max, rms });

describe("spectrum feed", () => {
  it("reads each side's meter from its column: the larger of -min and max, and the RMS, in dBFS", () => {
    expect(levelsOf({ input: side(-1, 0.5, 0.5), output: side(-0.25, 0.5, 0) })).toEqual({
      input: { peak: 0, rms: -6 },
      output: { peak: -6, rms: LEVEL_FLOOR_DB },
    });
  });

  it("hands every frame, with its time, to each listener until it leaves", () => {
    const feed = createSpectrumFeed();
    const heard: number[] = [];
    const leave = feed.subscribe((frame, now) => heard.push(frame.output.rms, now));
    feed.update({ input: side(0, 0, 0), output: side(0, 0, 0.1) }, 10);
    leave();
    feed.update({ input: side(0, 0, 0), output: side(0, 0, 0.2) }, 43);
    expect(heard).toEqual([0.1, 10]);
  });
});
