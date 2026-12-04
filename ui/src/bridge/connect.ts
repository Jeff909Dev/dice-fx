import { createJuceEngine, type JuceGlobal } from "./juce";
import type { Engine } from "./types";

export type HostWindow = {
  __JUCE__?: JuceGlobal;
  location?: { search: string };
};

/**
 * Inside the plugin `window.__JUCE__.backend` exists and the UI talks to C++.
 * Anywhere else (a browser, the screenshot harness) it falls back to the mock
 * engine, loaded as its own chunk so the plugin never parses it.
 */
export async function connectEngine(win: HostWindow): Promise<Engine> {
  const juce = win.__JUCE__;
  if (juce?.backend) return createJuceEngine({ ...juce, backend: juce.backend });
  const { createMockEngine, mockOptionsFromSearch } = await import("./mock");
  return createMockEngine(mockOptionsFromSearch(win.location?.search ?? ""));
}
