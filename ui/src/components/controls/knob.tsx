import { useSlider, type SliderProps } from "./use-slider";
import { arcFor, describeArc, polarToCartesian, TRACK } from "./knob-geometry";

/**
 * Stepista 2.0.2 knob (Dirección 3, MOCKUP_TPL `.dial`/`.ring`/`.disc`):
 * a 2 px ring on `--stp-knob-track`, a flat disc with contained relief and a
 * pointer dot. Ported without Stepista's help system; adds bipolar arcs,
 * float steps and three layouts.
 */
type KnobProps = SliderProps & {
  /** Arc grows from the top (zero) instead of from the minimum. */
  bipolar?: boolean;
  /** Dial diameter in px, a multiple of 4. */
  size?: number;
  label: string;
  /** The name a screen reader and the tooltip give, when the label alone is ambiguous ("MIX" of PITCH): the label by default. */
  ariaLabel?: string;
  /** Value text inside the dial, where a unit has no room. */
  format: (value: number) => string;
  /** The value with its unit, "53 %": beside an inline knob, in the tooltip and as aria-valuetext; defaults to format. */
  valueText?: (value: number) => string;
  /** stack: label under the dial. inline: label and value to the right. bare: the dial alone. */
  layout?: "stack" | "inline" | "bare";
  /** Why the knob does not sound now, such as "SC is off": it dims, says so in its tooltip and keeps turning. */
  inactive?: string;
  /** What else the tooltip says, after the value. */
  hint?: string;
  /** The host parameter it sets, as data-param: the controls check finds every parameter by it. */
  param?: string;
};

/** Scale the dial from its 46 px reference geometry to fit the 4 px grid. */
const DIAL_BASE = 46;
const DEFAULT_SIZE = 48;

export function Knob({
  value,
  onChange,
  onGestureEnd,
  min,
  max,
  step,
  nudge,
  defaultValue,
  bipolar = false,
  size = DEFAULT_SIZE,
  label,
  ariaLabel,
  format,
  valueText,
  layout = "stack",
  wheel = true,
  inactive,
  hint,
  param,
}: KnobProps) {
  const { valueShown, bindings } = useSlider({ value, onChange, onGestureEnd, min, max, step, nudge, defaultValue, wheel });

  const d = size;
  const center = d / 2;
  const ringStroke = 2;
  const ringRadius = center - ringStroke / 2;
  const discInset = Math.round((5 / DIAL_BASE) * d);
  const pointerRadius = center - discInset - 3.5 * (d / DIAL_BASE);
  const pointerDiameter = d >= 40 ? 3 : 2.5;

  const { fromDeg, pointerDeg } = arcFor(value, min, max, bipolar);
  const trackPath = describeArc(center, center, ringRadius, TRACK.fromDeg, TRACK.toDeg);
  const valuePath = describeArc(center, center, ringRadius, Math.min(fromDeg, pointerDeg), Math.max(fromDeg, pointerDeg));
  const pointer = polarToCartesian(center, center, pointerRadius, pointerDeg);
  const text = format(value);
  // The value with its unit: the inline value, the tooltip and aria-valuetext.
  const fullText = valueText ? valueText(value) : text;
  const showInside = layout !== "inline" && (d >= 40 || (layout === "bare" && valueShown));
  // At 40 px the disc is 32 px and five characters of 11 px mono ("HP1k2", "−12.0") are 33: a tighter
  // tracking keeps them inside at the same size.
  const insideFont = d >= 46 ? "text-[12px]" : d >= 40 ? "text-[11px] tracking-[-0.05em]" : "text-[10px]";
  // Inactive, the marks that read as the value step down to the disabled grey; the knob still turns.
  const ink = inactive ? "var(--dfx-disabled)" : "var(--foreground)";

  const dial = (
    <div
      {...bindings}
      aria-label={ariaLabel ?? label}
      aria-valuetext={fullText}
      title={`${ariaLabel ?? label}: ${fullText}${hint ? `. ${hint}` : ""}${inactive ? `. ${inactive}` : ""}`}
      data-knob={label.toLowerCase()}
      data-param={param}
      className="relative shrink-0 cursor-grab rounded-full outline-none active:cursor-grabbing hover:[--stp-knob-track:var(--stp-knob-track-hover)] focus-visible:ring-2 focus-visible:ring-[#F59E0B]/60 focus-visible:[--stp-knob-track:var(--stp-knob-track-hover)]"
      style={{ width: d, height: d, touchAction: "none", ["--stp-knob-track" as string]: "var(--border)" }}
    >
      <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden="true" className="absolute inset-0">
        <path d={trackPath} fill="none" stroke="var(--stp-knob-track)" strokeWidth={ringStroke} strokeLinecap="butt" />
        {valuePath && <path d={valuePath} fill="none" stroke={ink} strokeWidth={ringStroke} strokeLinecap="butt" />}
      </svg>
      <div
        className="absolute rounded-full"
        style={{
          inset: discInset,
          background: "radial-gradient(circle at 50% 30%, #2a2a2f, #1c1c20 60%, #161619)",
          boxShadow: "var(--stp-relief-up), 0 2px 2px rgba(0,0,0,.9)",
        }}
      />
      <div
        className="absolute rounded-full"
        style={{ width: pointerDiameter, height: pointerDiameter, left: pointer.x, top: pointer.y, transform: "translate(-50%, -50%)", background: ink }}
      />
      {showInside && (
        <div className={`pointer-events-none absolute inset-0 flex items-center justify-center font-mono ${insideFont} font-semibold tabular-nums`} style={{ color: ink }}>
          {text}
        </div>
      )}
    </div>
  );

  if (layout === "bare") return dial;

  if (layout === "inline") {
    return (
      <div className="flex items-center gap-2 select-none">
        {dial}
        <div className="flex min-w-[52px] flex-col gap-0.5 leading-none">
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--muted)]">{label}</span>
          <span className="font-mono text-[11px] font-semibold tabular-nums" style={{ color: ink }}>
            {fullText}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 select-none">
      {dial}
      <span className="font-mono text-[10px] font-medium uppercase leading-[12px] tracking-[0.14em] text-[var(--muted)]">{label}</span>
    </div>
  );
}
