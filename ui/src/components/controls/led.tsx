/**
 * Active toggles use a white LED. Amber at
 * rest is only GENERATE, the selection and the logo.
 */
export function Led({ on = false, className = "" }: { on?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-[5px] w-[5px] shrink-0 rounded-full ${on ? "bg-[var(--foreground)]" : "bg-[#2c2c31]"} ${className}`}
    />
  );
}
