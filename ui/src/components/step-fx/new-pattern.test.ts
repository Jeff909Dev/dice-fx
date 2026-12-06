import { describe, expect, it } from "vitest";
import { IconShuffle } from "../icons";
import { NEW_PATTERN } from "./new-pattern";

describe("NEW_PATTERN, the button that deals STEP FX a new pattern", () => {
  it("is the direction in use, SHUFFLE: the crossing arrows", () => {
    expect(NEW_PATTERN.Icon).toBe(IconShuffle);
  });

  it("is called New pattern, because it deals a fresh pattern and never reorders the painted steps", () => {
    expect(NEW_PATTERN.label).toBe("New pattern");
  });
});
