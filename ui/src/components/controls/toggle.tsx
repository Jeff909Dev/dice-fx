import type { CSSProperties, ReactNode } from "react";
import { DISABLED_STYLE } from "./button";
import { Led } from "./led";

/**
 * On/off buttons (M, S, HOLD, KEY, DC, MONO, LIMIT, KEY FOLLOW). "On" is a
 * lit, raised surface in white, never amber: the amber budget at rest is
 * GENERATE, the selection and the logo.
 * - `letter`: a 24 px square (M, S) that inverts when on.
 * - `led`: an LED plus a label.
 */
type ToggleProps = {
  on: boolean;
  onChange: (on: boolean) => void;
  label: ReactNode;
  ariaLabel?: string;
  look?: "letter" | "led";
  disabled?: boolean;
  height?: 24 | 28;
  className?: string;
  /** The hover text; ariaLabel by default, which says what the toggle does. */
  title?: string;
  /** The host parameter it sets, as data-param. */
  param?: string;
};

export const OFF: CSSProperties = { backgroundImage: "var(--stp-btn-grad)", boxShadow: "var(--stp-relief-up)", color: "var(--muted)" };
export const LETTER_ON: CSSProperties = {
  backgroundImage: "linear-gradient(180deg,#f2f2f5,#d6d6dc)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,.6), inset 0 0 0 1px #0a0a0c, 0 1px 0 rgba(0,0,0,.9)",
  color: "#0e0e10",
};
const LED_ON: CSSProperties = { backgroundImage: "var(--dfx-on-grad)", boxShadow: "var(--stp-relief-up)", color: "#ffffff" };

export function Toggle({ on, onChange, label, ariaLabel, look = "led", disabled = false, height = 24, className = "", title, param }: ToggleProps) {
  const style = disabled ? DISABLED_STYLE : on ? (look === "letter" ? LETTER_ON : LED_ON) : OFF;
  const box = look === "letter" ? "w-6 justify-center text-[11px]" : "gap-1.5 px-2 text-[10px] tracking-[0.14em]";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={ariaLabel}
      data-param={param}
      title={title ?? ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!on)}
      style={style}
      className={`inline-flex shrink-0 select-none items-center rounded-[var(--stp-radius-sm)] font-mono font-semibold uppercase outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
        height === 24 ? "h-6" : "h-7"
      } ${box} ${disabled ? "cursor-not-allowed" : "cursor-pointer hover:brightness-110"} ${className}`}
    >
      {look === "led" && <Led on={on && !disabled} />}
      {label}
    </button>
  );
}
