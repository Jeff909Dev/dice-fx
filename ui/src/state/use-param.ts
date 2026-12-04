import { PARAM_BY_ID, type ParamId } from "@shared/contract";
import { useRef } from "react";
import { paramOf } from "../domain/params";
import { useCoalesced } from "./use-coalesced";
import { useEngine } from "./use-engine";

/**
 * A host parameter as a knob turns it: its value (the knob's own while it moves), at most one
 * param.set per animation frame, and a param.gesture around each drag, key run or wheel gesture,
 * so a host that records automation records one move. A toggle or a choice sends param.set alone:
 * the engine makes it a gesture of its own.
 */
export function useParam(id: ParamId) {
  const { state, send } = useEngine();
  const open = useRef(false);
  const engineValue = state ? paramOf(state, id) : (PARAM_BY_ID.get(id)?.default ?? 0);
  const coalesced = useCoalesced(engineValue, (value) => void send({ type: "param.set", id, value }));
  return {
    value: coalesced.value,
    onChange: (value: number) => {
      if (!open.current) {
        open.current = true;
        void send({ type: "param.gesture", id, begin: true });
      }
      coalesced.onChange(value);
    },
    onGestureEnd: () => {
      coalesced.onGestureEnd();
      if (!open.current) return;
      open.current = false;
      void send({ type: "param.gesture", id, begin: false });
    },
  };
}
