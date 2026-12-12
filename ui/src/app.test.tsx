import type { GroupId, Mode } from "@shared/contract";
import { act, createContext } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { freshState } from "./bridge/mock";

// Exercise the real App and STEP panel through React's mount/unmount cycle. Vitest runs
// in Node, so supply just the host nodes React needs and capture the controls' callbacks.
function container() {
  const doc = Object.assign(new EventTarget(), {
    createElement: (tagName: string): HTMLElement =>
      Object.assign(new EventTarget(), {
        nodeType: 1,
        tagName,
        ownerDocument: doc,
        style: {},
        setAttribute() {},
        removeAttribute() {},
        appendChild() {},
        removeChild() {},
      }) as unknown as HTMLElement,
    createTextNode: (text: string) => ({ nodeValue: text }),
  });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", { document: doc, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return doc.createElement("div");
}

const view = { state: freshState(), send: vi.fn(), frames: { add: () => () => {} } };
vi.mock("./state/use-engine", () => ({
  EngineContext: createContext(null),
  useEngine: () => view,
  useEngineConnection: () => view,
}));
vi.mock("./components/header", () => ({ Header: () => null }));
vi.mock("./components/footer", () => ({ Footer: () => null }));
vi.mock("./components/overlay/tooltip-layer", () => ({ TooltipLayer: () => null }));
vi.mock("./components/spectrogram/spectrogram", () => ({ SpectrumAxis: () => null, SpectrumView: () => null }));
vi.mock("./components/single/single-chain", () => ({ SingleChain: () => null }));
vi.mock("./components/step-fx/step-grid", () => ({ StepGrid: () => null, ROW_GAP: 0, ROW_HEIGHT: 20 }));
vi.mock("./components/controls/segmented", () => ({ Segmented: () => null }));

let chooseGroup: (group: GroupId) => void;
let setDensity: (density: number) => void;
let newPattern: () => void;
vi.mock("./components/controls/select", () => ({
  Select({ onChange }: { onChange: typeof chooseGroup }) {
    chooseGroup = onChange;
    return null;
  },
}));
vi.mock("./components/controls/knob", () => ({
  Knob({ label, onChange }: { label: string; onChange: typeof setDensity }) {
    if (label === "DENSITY") setDensity = onChange;
    return null;
  },
}));
vi.mock("./components/controls/button", () => ({
  Button({ ariaLabel, onClick }: { ariaLabel: string; onClick: typeof newPattern }) {
    if (ariaLabel === "New pattern") newPattern = onClick;
    return null;
  },
}));

it("keeps BASS and 80% density for New pattern across STEP → SINGLE → STEP", async () => {
  const root = createRoot(container());
  try {
    const { App } = await import("./app");
    const show = async (mode: Mode) => {
      view.state = { ...view.state, mode };
      await act(() => root.render(<App />));
    };
    await show("step");
    await act(() => {
      chooseGroup("bass");
      setDensity(0.8);
    });
    await show("single");
    await show("step");
    expect(view.send).not.toHaveBeenCalled();
    await act(newPattern);
    expect(view.send).toHaveBeenCalledExactlyOnceWith({ type: "step.dice", group: "bass", density: 0.8, seed: expect.any(Number) });
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
