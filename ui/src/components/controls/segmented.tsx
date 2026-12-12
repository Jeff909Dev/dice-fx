import { useRef, type KeyboardEvent, type ReactNode } from "react";

/**
 * A radio group drawn as one sunken window (BARS 1|2|4|8): the chosen
 * segment is raised and white, never amber (Stepista U2-3: a value that is
 * merely "current" is not a selection worth the accent).
 */
type SegmentedProps<V extends string | number | boolean> = {
  /** A label that is not text (an icon) needs `ariaLabel`. `title`: what choosing it does, its tooltip. */
  options: readonly { value: V; label: ReactNode; ariaLabel?: string; title?: string; param?: string }[];
  value: V;
  onChange: (value: V) => void;
  ariaLabel: string;
  /** What the group chooses: the tooltip of each segment that says nothing of its own. */
  title?: string;
  /** "auto": each segment as wide as its label. */
  segmentWidth?: number | "auto";
  /** Why the choice does not sound now, such as "SC is off": the segments dim, say so in their tooltip and still choose. */
  inactive?: string;
  /** 28 px (the default) or 20 px, for a choice that sits in a 20 px row of the STEP FX grid. */
  height?: 20 | 28;
  /** The host parameter it sets, as data-param. */
  param?: string;
};

export function Segmented<V extends string | number | boolean>({ options, value, onChange, ariaLabel, title, segmentWidth = 28, inactive, height = 28, param }: SegmentedProps<V>) {
  const small = height === 20;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (index + delta + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-param={param}
      onKeyDown={onKeyDown}
      className={`flex ${small ? "h-5" : "h-7"} items-center gap-0.5 rounded-[var(--stp-radius-sm)] p-0.5`}
      style={{ background: "var(--display)", boxShadow: "var(--stp-relief-down)" }}
    >
      {options.map((o, i) => {
        const checked = i === index;
        // Inactive, the chosen segment stays raised and every label steps down a grey.
        const tone = inactive
          ? checked
            ? "text-[var(--muted)]"
            : "text-[var(--dfx-disabled)] hover:text-[var(--muted)]"
          : checked
            ? "text-white"
            : "text-[var(--muted)] hover:text-[var(--foreground)]";
        return (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={o.ariaLabel}
            data-param={o.param}
            title={[o.title ?? o.ariaLabel ?? title, inactive].filter(Boolean).join(". ") || undefined}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(o.value)}
            // The window's 2 px padding around a 24 px segment keeps the group at 28 px, on the 4 px grid (16 in 20).
            style={{ ...(segmentWidth !== "auto" && { width: segmentWidth }), ...(checked ? { backgroundImage: "var(--dfx-on-grad)", boxShadow: "var(--stp-relief-up)" } : {}) }}
            className={`flex ${small ? "h-4 text-[10px]" : "h-6 text-[11px]"} cursor-pointer items-center justify-center whitespace-nowrap rounded-[var(--stp-radius-sm)] font-mono${segmentWidth === "auto" ? " px-2" : ""} font-semibold tabular-nums outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B] ${tone}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
