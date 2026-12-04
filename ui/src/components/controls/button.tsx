import { forwardRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "icon";

type NativeButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "disabled" | "type" | "style" | "className" | "aria-label" | "aria-pressed"
>;

type ButtonProps = NativeButtonProps & {
  children: ReactNode;
  variant?: ButtonVariant;
  /** xs 24, sm 28, md 32, lg 40 px: all on the 4 px grid and at or above the 24 px target. */
  size?: "xs" | "sm" | "md" | "lg";
  disabled?: boolean;
  ariaLabel?: string;
  ariaPressed?: boolean;
  className?: string;
  style?: CSSProperties;
};

// Stepista's xs was 22 px drawn plus a pseudo-element to reach the target;
// The control uses 24 px so the lane grid stays on whole 4 px steps.
const SIZE = {
  xs: "h-6 px-2 text-[11px]",
  sm: "h-7 px-3 text-[12px]",
  md: "h-8 px-4 text-[13px]",
  lg: "h-10 px-6 text-[14px]",
} as const;

const ICON_SIZE = {
  xs: "h-6 w-6 p-0",
  sm: "h-7 w-7 p-0",
  md: "h-8 w-8 p-0",
  lg: "h-10 w-10 p-0",
} as const;

/** Stepista Dirección 3 (MOCKUP_TPL `.relief .btn*`): 2-stop gradients and line relief, no glow. */
export const VARIANT_STYLE: Record<ButtonVariant, CSSProperties> = {
  primary: {
    backgroundImage: "var(--stp-amber-grad)",
    color: "#1a0f00",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,.35), inset 0 -1px 0 rgba(0,0,0,.25), 0 1px 0 rgba(0,0,0,.9)",
  },
  secondary: { backgroundImage: "var(--stp-btn-grad)", color: "var(--foreground)", boxShadow: "var(--stp-relief-up)" },
  ghost: { backgroundImage: "linear-gradient(180deg,#1c1c1f,#151517)", color: "var(--foreground)", boxShadow: "var(--stp-relief-up)" },
  icon: { backgroundImage: "var(--stp-btn-grad)", color: "var(--muted)", boxShadow: "var(--stp-relief-up)" },
};

/** Disabled = explicit zinc-500 with a 1 px outline, never opacity (Stepista U2-8). */
export const DISABLED_STYLE: CSSProperties = {
  backgroundImage: "none",
  boxShadow: "inset 0 0 0 1px var(--border)",
  color: "var(--dfx-disabled)",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { children, variant = "secondary", size = "sm", disabled = false, ariaLabel, ariaPressed, className = "", style, title, ...rest },
  ref,
) {
  const base = disabled ? DISABLED_STYLE : VARIANT_STYLE[variant];
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      disabled={disabled}
      // The hover text says what an icon or a short label does: ariaLabel unless the caller says more.
      title={title ?? ariaLabel}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      style={{ ...base, ...style }}
      className={`inline-flex shrink-0 select-none items-center justify-center gap-1.5 rounded-[var(--stp-radius-sm)] font-semibold outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
        disabled ? "cursor-not-allowed" : "cursor-pointer transition-[filter] duration-150 hover:brightness-110 active:brightness-95"
      } ${variant === "icon" ? ICON_SIZE[size] : SIZE[size]} ${className}`}
    >
      {children}
    </button>
  );
});
