import type { CSSProperties, ReactNode } from "react";
import { IconCheck } from "../icons";

/** A checked box is lit white like a toggle that is on, never amber. Disabled is an explicit outline, never opacity. */
const OFF: CSSProperties = { background: "var(--display)", boxShadow: "var(--stp-relief-down)" };
const ON: CSSProperties = {
  backgroundImage: "linear-gradient(180deg,#f2f2f5,#d6d6dc)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,.6), inset 0 0 0 1px #0a0a0c",
  color: "#0e0e10",
};
const DISABLED: CSSProperties = { boxShadow: "inset 0 0 0 1px var(--border)" };

type CheckboxProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  /** The hover text; ariaLabel by default. */
  title?: string;
  disabled?: boolean;
  children: ReactNode;
};

export function Checkbox({ checked, onChange, ariaLabel, title, disabled = false, children }: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex h-6 min-w-0 items-center gap-2 rounded-[var(--stp-radius-sm)] px-1 text-left outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B] ${
        disabled ? "cursor-not-allowed text-[var(--dfx-disabled)]" : "cursor-pointer text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
      }`}
    >
      <span aria-hidden="true" className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px]" style={disabled ? DISABLED : checked ? ON : OFF}>
        {checked && !disabled && <IconCheck size={10} />}
      </span>
      {children}
    </button>
  );
}
