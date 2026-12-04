import { useRef, type KeyboardEvent } from "react";

/** A vertical radio group for choices too long for Segmented. The chosen one is lit white, never amber. */
type RadioListProps<V extends string> = {
  /** `title`: what choosing it does; by default the group's name and the option's. */
  options: readonly { value: V; label: string; title?: string }[];
  value: V;
  onChange: (value: V) => void;
  ariaLabel: string;
};

export function RadioList<V extends string>({ options, value, onChange, ariaLabel }: RadioListProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (index + delta + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={ariaLabel} onKeyDown={onKeyDown} className="flex flex-col">
      {options.map((o, i) => {
        const checked = i === index;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            title={o.title ?? `${ariaLabel}: ${o.label}`}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={`flex h-6 cursor-pointer items-center gap-2 rounded-[var(--stp-radius-sm)] px-1 text-left text-[12px] outline-none hover:bg-[var(--surface-hover)] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#F59E0B] ${
              checked ? "font-medium text-[var(--foreground)]" : "text-[var(--muted)]"
            }`}
          >
            <span
              aria-hidden="true"
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full"
              style={{ background: "var(--display)", boxShadow: "var(--stp-relief-down)" }}
            >
              {checked && <span className="h-1.5 w-1.5 rounded-full bg-[var(--foreground)]" />}
            </span>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
