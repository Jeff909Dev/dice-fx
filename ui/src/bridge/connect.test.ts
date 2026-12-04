import type { EngineState } from "@shared/contract";
import { describe, expect, it } from "vitest";
import { connectEngine } from "./connect";
import type { JuceBackend } from "./juce";

const backend = (): JuceBackend & { invokes: unknown[] } => {
  const invokes: unknown[] = [];
  return {
    invokes,
    addEventListener: () => 0,
    removeEventListener: () => {},
    emitEvent: (_id, payload) => invokes.push(payload),
  };
};

describe("connectEngine", () => {
  it("talks to JUCE when window.__JUCE__.backend exists", async () => {
    const juce = backend();
    const engine = await connectEngine({ __JUCE__: { backend: juce } });
    expect(engine.kind).toBe("juce");
    void engine.send({ type: "ui.ready" });
    expect(juce.invokes).toEqual([{ name: "dfx_command", params: [{ type: "ui.ready" }], resultId: 0 }]);
    engine.dispose();
  });

  it("falls back to the mock engine in a plain browser, and the mock answers ui.ready with a full state", async () => {
    const engine = await connectEngine({ location: { search: "?mode=step&preset=LO-FI" } });
    expect(engine.kind).toBe("mock");
    const states: EngineState[] = [];
    engine.on("state", (s) => states.push(s));
    await expect(engine.send({ type: "ui.ready" })).resolves.toEqual({ ok: true });
    expect(states[0]?.mode).toBe("step");
    expect(states[0]?.preset).toEqual({ name: "LO-FI", modified: false });
    expect(states[0]?.transport.source).toBe("internal");
    engine.dispose();
  });

  it("falls back to the mock when __JUCE__ exists without a backend", async () => {
    const engine = await connectEngine({ __JUCE__: {} });
    expect(engine.kind).toBe("mock");
    engine.dispose();
  });
});
