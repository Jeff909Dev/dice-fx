import { describe, expect, it } from "vitest";
import { contrastRatio, hslHue, oklabDistance } from "./color";
import { DISPLAY_BG, SIDE_TONES, STEREO_TONE } from "./tones";

describe("side tones", () => {
  const all = Object.values(SIDE_TONES).flatMap((t) => [t.peak, t.rms]);

  it("never read as the amber accent", () => {
    for (const c of all) {
      const h = hslHue(c);
      expect(h < 30 || h > 50, `${c} hue ${h}`).toBe(true);
    }
  });

  it("hold 4.5:1 on the display", () => {
    for (const c of all) expect(contrastRatio(c, DISPLAY_BG), c).toBeGreaterThanOrEqual(4.5);
  });

  it("tell the input from the output", () => {
    expect(oklabDistance(SIDE_TONES.input.peak, SIDE_TONES.output.peak)).toBeGreaterThan(0.12);
  });
});

describe("the stereo tone", () => {
  it("never reads as the amber accent, holds 4.5:1 on the display, and is told from the input and the output", () => {
    const h = hslHue(STEREO_TONE);
    expect(h < 30 || h > 50, `${STEREO_TONE} hue ${h}`).toBe(true);
    expect(contrastRatio(STEREO_TONE, DISPLAY_BG)).toBeGreaterThanOrEqual(4.5);
    expect(oklabDistance(STEREO_TONE, SIDE_TONES.input.peak)).toBeGreaterThan(0.12);
    expect(oklabDistance(STEREO_TONE, SIDE_TONES.output.peak)).toBeGreaterThan(0.12);
  });
});
