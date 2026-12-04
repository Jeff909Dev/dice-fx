import { describe, expect, it } from "vitest";
import { layoutScale, middleTruncate } from "./middle-truncate";

/** One unit per character: the width budget reads as a character budget. */
const chars = (s: string) => s.length;

describe("middleTruncate", () => {
  it("returns a name that fits unchanged", () => {
    expect(middleTruncate("90HR_130_Am_Houseu_Bass", 23, chars)).toBe("90HR_130_Am_Houseu_Bass");
  });

  it("keeps the distinctive tail and drops the separators next to the ellipsis", () => {
    expect(middleTruncate("FF_THB_126_drum_loop_rustic_kick", 19, chars)).toBe("FF_THB…rustic_kick");
  });

  it("gives the tail twice the room of the head", () => {
    const [head = "", tail = ""] = middleTruncate("PIV_DJK_DRUMLOOP_126_Hideout_Perc", 22, chars).split("…");
    expect(head).toBe("PIV_DJK");
    expect(tail).toBe("6_Hideout_Perc");
    expect(tail.length).toBe(2 * head.length);
  });

  it("never exceeds the width it is given", () => {
    const name = "PIV_DJK_DRUMLOOP_126_Hideout_Perc";
    for (let width = 1; width < name.length; width++) {
      expect(middleTruncate(name, width, chars).length).toBeLessThanOrEqual(width);
    }
  });

  it("uses the measured width, not the character count", () => {
    const wideCaps = (s: string) => [...s].reduce((w, c) => w + (c >= "A" && c <= "Z" ? 2 : 1), 0);
    const shown = middleTruncate("AAAA_bbbb_cccc_dddd", 12, wideCaps);
    expect(wideCaps(shown)).toBeLessThanOrEqual(12);
    expect(shown.endsWith("dddd")).toBe(true);
  });

  it("falls back to the ellipsis alone when nothing else fits", () => {
    expect(middleTruncate("FF_THB_126_drum_loop_rustic_kick", 0, chars)).toBe("…");
  });
});

describe("layoutScale", () => {
  // WKWebView's canvas measures Geist's variable font at 600 narrower than the page lays it out: a
  // capital takes 0.3 more of the page's width than the canvas gives it, a letter 0.1 more.
  const canvas = chars;
  const laidOut = (s: string) => [...s].reduce((w, c) => w + 1 + (c >= "A" && c <= "Z" ? 0.3 : 0.1), 0);
  const name = "MT2_MNL_BASSLOOP_125_Reese_Ebm";

  /** LoopName's passes: fit by the scaled canvas, read what the page laid out, learn, until nothing changes. */
  const settle = (width: number) => {
    let scale = 1;
    for (let pass = 1; pass <= 8; pass++) {
      const shown = middleTruncate(name, width, (s) => canvas(s) * scale);
      const next = layoutScale(scale, canvas(shown), laidOut(shown));
      if (next === null) return { shown, pass };
      scale = next;
    }
    throw new Error("never settled");
  };

  it("cuts until what the page lays out fits, in a few passes", () => {
    for (const width of [12, 18, 24, 30]) {
      const { shown, pass } = settle(width);
      expect(laidOut(shown)).toBeLessThanOrEqual(width);
      expect(pass).toBeLessThanOrEqual(3);
      expect(shown.endsWith("Ebm")).toBe(true);
    }
  });

  it("changes nothing when the page lays out what the canvas measured", () => {
    expect(layoutScale(1, 174, 174)).toBeNull();
    expect(layoutScale(1, 0, 0)).toBeNull();
  });

  it("never lowers the scale it learned", () => {
    expect(layoutScale(1.06, 100, 103)).toBeNull();
    expect(layoutScale(1.02, 100, 106)).toBeCloseTo(1.06);
  });
});
