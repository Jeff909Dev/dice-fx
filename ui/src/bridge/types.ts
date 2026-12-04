import type { Command, CommandResult, EngineState, SpectrumFrame, TransportTick } from "@shared/contract";

/** The three C++ -> JS events, keyed by the name the UI uses. */
export type EngineEventMap = {
  state: EngineState;
  transport: TransportTick;
  spectrum: SpectrumFrame;
};

export type EngineEventName = keyof EngineEventMap;

export type Unsubscribe = () => void;

/** Every command resolves, never rejects. */
export type Send = (cmd: Command) => Promise<CommandResult>;

/**
 * What the UI talks to. Two implementations: the JUCE backend inside the
 * plugin (`juce.ts`) and the in-browser mock (`mock/`). The UI never knows
 * which one it has beyond `kind`.
 */
export interface Engine {
  readonly kind: "juce" | "mock";
  send: Send;
  on<E extends EngineEventName>(event: E, listener: (payload: EngineEventMap[E]) => void): Unsubscribe;
  /** Drops listeners and timers; the view calls it on unmount. */
  dispose(): void;
}
