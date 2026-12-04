import {
  EVENT_HOVER,
  EVENT_SPECTRUM,
  EVENT_STATE,
  EVENT_TRANSPORT,
  MODES,
  NATIVE_COMMAND,
  SINGLE_FX_KINDS,
  SPECTRUM_BANDS,
  STEP_FX_KINDS,
  type Command,
  type CommandResult,
  type HostHover,
} from "@shared/contract";
import type { Engine, EngineEventMap, EngineEventName, Unsubscribe } from "./types";

/**
 * JUCE 8 WebBrowserComponent protocol for the pinned JUCE revision:
 * - JS -> C++: emit `__juce__invoke` {name, params, resultId}; the native function registered with
 *   `withNativeFunction(name)` gets `params`.
 * - C++ -> JS: its `complete(result)` arrives as `__juce__complete` {promiseId, result} with
 *   promiseId === resultId.
 * - Events from `emitEventIfBrowserIsVisible(id, payload)` arrive through
 *   `backend.addEventListener(id, fn)`.
 */
export type JuceBackend = {
  addEventListener: (eventId: string, fn: (payload: unknown) => void) => unknown;
  removeEventListener: (handle: unknown) => void;
  emitEvent: (eventId: string, payload: unknown) => void;
};

export type JuceGlobal = { backend?: JuceBackend; initialisationData?: Record<string, unknown> };

type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const TIMEOUT_MS = 5000;

const EVENT_IDS: Record<EngineEventName, string> = {
  state: EVENT_STATE,
  transport: EVENT_TRANSPORT,
  spectrum: EVENT_SPECTRUM,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The C++ side is another program: check the result's shape before trusting it. */
export function parseCommandResult(raw: unknown): CommandResult {
  if (!isRecord(raw) || typeof raw.ok !== "boolean") return { ok: false, error: "The engine sent a malformed result" };
  if (!raw.ok) return { ok: false, error: typeof raw.error === "string" ? raw.error : "Unknown engine error" };
  return { ok: true };
}

const isSlot = (s: unknown) => isRecord(s) && typeof s.on === "boolean" && isNumber(s.amount) && isNumber(s.a) && isNumber(s.b);
const isRow = (r: unknown) => isRecord(r) && typeof r.on === "boolean" && Array.isArray(r.steps) && isNumber(r.amount) && isNumber(r.option);
const isBandList = (b: unknown) => Array.isArray(b) && b.length === SPECTRUM_BANDS && b.every(isNumber);
const isSide = (s: unknown) =>
  isRecord(s) && isBandList(s.bands) && (s.side === undefined || isBandList(s.side)) && isNumber(s.min) && isNumber(s.max) && isNumber(s.rms);

/** Event payload guards: drop what cannot be drawn instead of crashing the view. */
const EVENT_GUARDS: { [E in EngineEventName]: (payload: unknown) => payload is EngineEventMap[E] } = {
  state: (p): p is EngineEventMap["state"] =>
    isRecord(p) &&
    p.version === 1 &&
    (MODES as readonly unknown[]).includes(p.mode) &&
    isRecord(p.single) &&
    SINGLE_FX_KINDS.every((k) => isSlot((p.single as Record<string, unknown>)[k])) &&
    isRecord(p.step) &&
    isRecord(p.step.rows) &&
    STEP_FX_KINDS.every((k) => isRow((p.step as { rows: Record<string, unknown> }).rows[k])) &&
    isRecord(p.global) &&
    isNumber(p.global.mix) &&
    isNumber(p.global.output) &&
    typeof p.global.bypass === "boolean" &&
    isRecord(p.preset) &&
    typeof p.preset.name === "string" &&
    isRecord(p.transport) &&
    isNumber(p.internalBpm),
  transport: (p): p is EngineEventMap["transport"] =>
    isRecord(p) && isNumber(p.ppq) && isNumber(p.bpm) && typeof p.playing === "boolean" && (p.source === "host" || p.source === "internal"),
  spectrum: (p): p is EngineEventMap["spectrum"] => isRecord(p) && isSide(p.input) && isSide(p.output) && (p.ppq === undefined || isNumber(p.ppq)),
};

/** Calls `listener` with each dfx_hover the editor sends; what is neither a point nor null is dropped. */
export function onHostHover(backend: JuceBackend, listener: (at: HostHover) => void): Unsubscribe {
  const handle = backend.addEventListener(EVENT_HOVER, (p) => {
    if (p === null) listener(null);
    else if (isRecord(p) && typeof p.x === "number" && typeof p.y === "number") listener({ x: p.x, y: p.y });
  });
  return () => backend.removeEventListener(handle);
}

export function createJuceEngine(
  juce: JuceGlobal & { backend: JuceBackend },
  timers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as number) },
): Engine {
  const { backend } = juce;
  const pending = new Map<number, (raw: unknown) => void>();
  const handles: unknown[] = [];
  let nextId = 0;

  const completion = backend.addEventListener("__juce__complete", (payload) => {
    if (!isRecord(payload) || typeof payload.promiseId !== "number") return;
    const resolve = pending.get(payload.promiseId);
    if (!resolve) return;
    pending.delete(payload.promiseId);
    resolve(payload.result);
  });

  function send(cmd: Command): Promise<CommandResult> {
    const resultId = nextId++;
    return new Promise((resolve) => {
      const timeout = timers.setTimeout(() => {
        if (!pending.delete(resultId)) return;
        resolve({ ok: false, error: `The engine did not answer ${cmd.type}` });
      }, TIMEOUT_MS);
      pending.set(resultId, (raw) => {
        timers.clearTimeout(timeout);
        resolve(parseCommandResult(raw));
      });
      backend.emitEvent("__juce__invoke", { name: NATIVE_COMMAND, params: [cmd], resultId });
    });
  }

  function on<E extends EngineEventName>(event: E, listener: (payload: EngineEventMap[E]) => void): Unsubscribe {
    const guard = EVENT_GUARDS[event] as (p: unknown) => p is EngineEventMap[E];
    const handle = backend.addEventListener(EVENT_IDS[event], (payload) => {
      if (guard(payload)) listener(payload);
    });
    handles.push(handle);
    return () => backend.removeEventListener(handle);
  }

  function dispose() {
    backend.removeEventListener(completion);
    handles.splice(0).forEach((h) => backend.removeEventListener(h));
    pending.clear();
  }

  return { kind: "juce", send, on, dispose };
}
