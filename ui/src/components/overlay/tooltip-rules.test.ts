import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onHostHover, type JuceBackend } from "../../bridge/juce";
import { createTooltipRules, SHOW_DELAY_MS, type Tip } from "./tooltip-rules";

type Control = { title: string };
/** Lane 1's KEEP, the one control of this page: 76 x 24 px from the page's top left corner. */
const KEEP: Control = { title: "Keeps this loop when you ROLL THE DICE, roll this lane or sketch." };

/** The page as the editor's dfx_hover reaches it (PluginEditor.cpp), and the tooltip it draws. */
function page() {
  const listeners: ((payload: unknown) => void)[] = [];
  const backend: JuceBackend = {
    addEventListener: (id, fn) => {
      if (id === "dfx_hover") listeners.push(fn);
      return fn;
    },
    removeEventListener: () => {},
    emitEvent: () => {},
  };
  let tip: Tip<Control> = { phase: "idle" };
  const rules = createTooltipRules<Control>({
    take: (el) => el.title,
    release: () => {},
    draw: (next) => {
      tip = next;
    },
    at: (x, y) => (x >= 0 && x < 76 && y >= 0 && y < 24 ? KEEP : null),
  });
  onHostHover(backend, rules.hover);
  return {
    hover: (payload: unknown) => listeners.forEach((fn) => fn(payload)),
    /** The tooltip's text, or null while none shows. */
    shown: () => (tip.phase === "shown" ? tip.text : null),
  };
}

describe("tooltips from the editor's word on the mouse, while the plugin window is not key", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => vi.useRealTimers());

  it("the mouse at a point over a control shows its tooltip after the delay, as resting on it does", () => {
    const p = page();
    p.hover({ x: 38, y: 12 });
    vi.advanceTimersByTime(SHOW_DELAY_MS - 1);
    expect(p.shown()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(p.shown()).toBe(KEEP.title);
  });

  it("the mouse moved to nothing, or gone from the web view, hides it", () => {
    const p = page();
    const showKeep = () => {
      p.hover({ x: 38, y: 12 });
      vi.advanceTimersByTime(SHOW_DELAY_MS);
    };
    showKeep();
    p.hover({ x: 300, y: 12 });
    expect(p.shown()).toBeNull();

    vi.advanceTimersByTime(1000);
    showKeep();
    expect(p.shown()).toBe(KEEP.title);
    p.hover(null);
    expect(p.shown()).toBeNull();
  });
});
