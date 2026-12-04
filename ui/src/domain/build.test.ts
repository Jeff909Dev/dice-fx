import { describe, expect, it } from "vitest";
import { buildFrom, buildLabel } from "./build";

const fallback = { version: "1.0.0", build: 412, commit: "0000000" };

describe("build id", () => {
  it("reads the plugin's version, build and commit as JUCE sends them, one array each", () => {
    const data = { pluginVersion: ["1.0.0"], pluginBuild: [339], pluginCommit: ["ec85317"], wrapper: ["Standalone"] };
    expect(buildLabel(buildFrom(data, fallback))).toBe("1.0.0 (339) · ec85317");
  });

  it("says when the checkout had changes", () => {
    const data = { pluginVersion: ["1.0.0"], pluginBuild: [340], pluginCommit: ["ec85317-dirty"] };
    expect(buildLabel(buildFrom(data, fallback))).toBe("1.0.0 (340) · ec85317-dirty");
  });

  it("falls back without the plugin, or with a part missing", () => {
    expect(buildFrom(undefined, fallback)).toBe(fallback);
    expect(buildFrom({ pluginVersion: ["1.0.0"], pluginCommit: ["ec85317"] }, fallback)).toBe(fallback);
  });
});
