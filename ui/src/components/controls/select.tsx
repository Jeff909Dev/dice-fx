import { useRef, useState, type KeyboardEvent } from "react";
import { IconChevronDown } from "../icons";
import { LoopName } from "../loop-name";
import { Popover } from "../overlay/popover";
import { useListbox } from "../overlay/use-listbox";

/**
 * Stepista 2.0.2 select (MOCKUP_TPL `.win`): a sunken window with the label
 * inside, a listbox with a real keyboard model, the chosen option in amber
 * (the "selection" slot of the amber budget, visible only while open).
 */
/** `title`: what choosing it does; by default the Select's name and the option's, "Root: C#". */
export type SelectOption<V extends string> = { value: V; label: string; title?: string };

type SelectProps<V extends string> = {
  options: readonly SelectOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Mono label inside the window, left of the value (KEY, SCALE...). */
  label?: string;
  /** Classes for the label alone: the header hides ROOT and SCALE under 1360 px. */
  labelClassName?: string;
  ariaLabel: string;
  /** What the choice does, its tooltip. */
  title?: string;
  height?: 20 | 24 | 28;
  param?: string;
  className?: string;
  /** Why the choice does not sound now, such as "Lift is Off": the value dims, the tooltip says so and it still opens. */
  inactive?: string;
  /** The labels are file names: the window cuts them in the middle, so their tail stays. */
  fileNames?: boolean;
};

export function Select<V extends string>({ options, value, onChange, label, labelClassName = "", ariaLabel, title, height = 28, param, className = "", inactive, fileNames = false }: SelectProps<V>) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = options.find((o) => o.value === value);
  const compact = height === 20;
  const tone = inactive ? "text-[var(--dfx-disabled)]" : "text-[var(--foreground)]";

  const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-param={param}
        aria-label={param ? ariaLabel : `${ariaLabel}: ${selected?.label ?? ""}`}
        aria-description={param ? selected?.label : undefined}
        title={[title, inactive].filter(Boolean).join(". ") || undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          background: compact ? "var(--stp-btn-grad)" : "var(--display)",
          boxShadow: compact ? "var(--stp-relief-up)" : open || hover ? "inset 0 0 0 1px var(--border-accent), var(--stp-relief-down)" : "var(--stp-relief-down)",
        }}
        className={`flex shrink-0 cursor-pointer items-center justify-between rounded-[var(--stp-radius-sm)] outline-none transition-shadow duration-150 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
          compact ? "h-5 gap-0.5 px-1 hover:brightness-110" : height === 24 ? "h-6 gap-2 px-2.5" : "h-7 gap-2 px-2.5"
        } ${className}`}
      >
        <span className={`flex min-w-0 items-center gap-2 ${fileNames ? "flex-1" : ""}`}>
          {label && <span className={`shrink-0 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--muted)] ${labelClassName}`}>{label}</span>}
          {fileNames ? (
            <LoopName name={selected?.label ?? "—"} className={`flex-1 text-left text-[12.5px] font-medium ${tone}`} />
          ) : (
            <span className={`min-w-0 truncate ${compact ? "text-[10px] font-semibold" : "text-[12.5px] font-medium"} ${tone}`}>{selected?.label ?? "—"}</span>
          )}
        </span>
        <IconChevronDown size={8} className={`shrink-0 text-[var(--muted)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <SelectList
          anchorRef={triggerRef}
          compact={compact}
          options={options}
          value={value}
          ariaLabel={ariaLabel}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
            triggerRef.current?.focus({ preventScroll: true });
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function SelectList<V extends string>({
  anchorRef,
  compact,
  options,
  value,
  ariaLabel,
  onPick,
  onClose,
}: {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  compact: boolean;
  options: readonly SelectOption<V>[];
  value: V;
  ariaLabel: string;
  onPick: (v: V) => void;
  onClose: () => void;
}) {
  const selectedStyle = compact ? "bg-[var(--surface-hover)] font-bold text-white" : "text-[var(--accent)]";
  const index = options.findIndex((o) => o.value === value);
  const list = useListbox({ layout: { columns: [options.length] }, labels: options.map((o) => o.label), initialIndex: index });
  return (
    <Popover anchorRef={anchorRef} onClose={onClose} role="listbox" ariaLabel={ariaLabel} matchWidth className="max-h-[240px] overflow-y-auto py-1">
      <div onKeyDown={list.onKeyDown}>
        {options.map((o, i) => {
          const isSelected = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              {...list.optionProps(i)}
              aria-selected={isSelected}
              title={o.title ?? `${ariaLabel}: ${o.label}`}
              onClick={() => onPick(o.value)}
              className={`flex h-7 w-full cursor-pointer items-center px-3 text-left text-[12.5px] font-medium outline-none hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] ${
                isSelected ? selectedStyle : "text-[var(--foreground)]"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </Popover>
  );
}
