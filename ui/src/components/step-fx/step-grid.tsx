import { STEP_FX_KINDS, STEP_FX_SPECS, type StepFx } from "@shared/contract";
import { paintStep } from "@shared/step-fx";
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { stepEmphasis, type StepEmphasis } from "../../domain/step-fx-view";
import { strokeChange, type GridPointer, type Stroke } from "../../domain/step-stroke";
import type { StepFxEdit } from "../../state/use-step-fx-draft";

export type Cursor = { row: number; step: number };

type StepGridProps = {
  fx: StepFx;
  cursor: Cursor;
  onCursor: (cursor: Cursor) => void;
  /** Edits inside the open gesture (a drag); end closes it; commit is a gesture of one change. */
  change: StepFxEdit;
  end: () => void;
  commit: StepFxEdit;
};

/** Cell paint on the panel: the beats and bars a step lighter, a painted step the foreground, never amber. */
const EMPTY: Record<StepEmphasis, string> = { bar: "#2c2c32", beat: "#232328", off: "#1c1c20" };
const PAINTED = "#e6e6ea";
/** A painted step on a row that is off: kept, silent. */
const PAINTED_OFF = "#5f5f68";
/** A row's height: 20 px, so each row's on, amount and option sit beside it. */
export const ROW_HEIGHT = 20;
/** The space between two rows. */
export const ROW_GAP = 4;

/**
 * The grid: a row per effect, a column per step. A press toggles the cell and dragging along the row
 * paints the same value, all one gesture; one tab stop, the arrows move, Enter toggles, Space stays
 * the DAW's. Every step spans the full height of its row.
 */
export function StepGrid({ fx, cursor, onCursor, change, end, commit }: StepGridProps) {
  const cells = useRef(new Map<string, HTMLDivElement>());
  const stroke = useRef<Stroke | null>(null);
  const at = { row: Math.min(cursor.row, STEP_FX_KINDS.length - 1), step: Math.min(cursor.step, fx.steps - 1) };

  const go = (row: number, step: number) => {
    onCursor({ row, step });
    cells.current.get(`${row}:${step}`)?.focus({ preventScroll: true });
  };
  const stepAtX = (el: HTMLElement, clientX: number) => {
    const box = el.getBoundingClientRect();
    return Math.min(fx.steps - 1, Math.max(0, Math.floor(((clientX - box.left) / (box.width || 1)) * fx.steps)));
  };
  const paint = (row: number, step: number, on: boolean) => {
    const kind = STEP_FX_KINDS[row];
    if (kind) change((f) => paintStep(f, kind, step, on));
  };

  const onPointer = (type: GridPointer["type"], e: PointerEvent<HTMLDivElement>) => {
    const cell = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-step-cell]") : null;
    const next = strokeChange(fx, stroke.current, {
      type,
      button: e.button,
      cell: cell ? { row: Number(cell.dataset.row), step: Number(cell.dataset.step) } : null,
      step: stepAtX(e.currentTarget, e.clientX),
    });
    stroke.current = next.stroke;
    if (next.ended) {
      // A release that came as a move leaves the pointer captured: the next press must reach its cell.
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      end();
    }
    if (next.began && next.stroke) {
      // The cell takes focus, not the text under the pointer: dragging paints instead of selecting.
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      go(next.stroke.row, next.stroke.last);
    }
    for (const c of next.paint) paint(c.row, c.step, c.on);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const { row, step } = at;
    const last = fx.steps - 1;
    const moves: Partial<Record<string, [number, number]>> = {
      ArrowLeft: [row, Math.max(0, step - 1)],
      ArrowRight: [row, Math.min(last, step + 1)],
      ArrowUp: [Math.max(0, row - 1), step],
      ArrowDown: [Math.min(STEP_FX_KINDS.length - 1, row + 1), step],
      Home: [row, 0],
      End: [row, last],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      go(...move);
    } else if (e.key === "Enter" && !e.repeat) {
      e.preventDefault();
      const kind = STEP_FX_KINDS[row];
      if (kind) commit((f) => paintStep(f, kind, step, !f.rows[kind].steps.includes(step)));
    }
  };

  return (
    <div
      role="grid"
      aria-label="STEP FX steps: Enter paints a step"
      title="Click a step to paint it on or off, or drag along a row to paint several. With the keyboard, the arrows move and Enter paints."
      aria-rowcount={STEP_FX_KINDS.length}
      aria-colcount={fx.steps}
      data-step-grid
      className="flex touch-none select-none flex-col"
      style={{ gap: ROW_GAP }}
      onPointerDown={(e) => onPointer("down", e)}
      onPointerMove={(e) => onPointer("move", e)}
      onPointerUp={(e) => onPointer("end", e)}
      onPointerCancel={(e) => onPointer("end", e)}
      onLostPointerCapture={(e) => onPointer("end", e)}
      onKeyDown={onKeyDown}
    >
      {STEP_FX_KINDS.map((kind, r) => {
        const { label } = STEP_FX_SPECS[kind];
        const row = fx.rows[kind];
        return (
          <div key={kind} role="row" aria-rowindex={r + 1} aria-label={label} className="relative" style={{ height: ROW_HEIGHT }}>
            {Array.from({ length: fx.steps }, (_, s) => {
              const painted = row.steps.includes(s);
              return (
                <div
                  key={s}
                  ref={(el) => {
                    if (el) cells.current.set(`${r}:${s}`, el);
                    else cells.current.delete(`${r}:${s}`);
                  }}
                  role="gridcell"
                  aria-colindex={s + 1}
                  aria-selected={painted}
                  aria-label={`${label} step ${s + 1}: ${painted ? "on" : "off"}`}
                  tabIndex={r === at.row && s === at.step ? 0 : -1}
                  data-step-cell={kind}
                  data-row={r}
                  data-step={s}
                  data-painted={painted || undefined}
                  onFocus={() => onCursor({ row: r, step: s })}
                  className="absolute top-0 bottom-0 cursor-pointer rounded-[1px] outline-none hover:shadow-[inset_0_0_0_1px_rgba(250,250,250,.45)] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#F59E0B]"
                  style={{ left: `calc(${(s / fx.steps) * 100}% + 1px)`, width: `calc(${100 / fx.steps}% - 2px)`, ...cellStyle(fx, s, painted, row.on) }}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function cellStyle(fx: StepFx, step: number, painted: boolean, on: boolean): CSSProperties {
  if (painted) return on ? { background: PAINTED, boxShadow: "inset 0 1px 0 rgba(255,255,255,.5)" } : { background: PAINTED_OFF };
  return { background: EMPTY[stepEmphasis(fx, step)] };
}
