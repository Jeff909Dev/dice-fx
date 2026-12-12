import { useSlider, type SliderProps } from "./use-slider";

type FaderProps = SliderProps & { param: string; label: string; valueText: string };

export function Fader({ param, label, valueText, ...slider }: FaderProps) {
  const { bindings } = useSlider(slider);
  const position = `${100 * (slider.value - slider.min) / (slider.max - slider.min)}%`;
  return (
    <div
      {...bindings}
      data-param={param}
      aria-label={label}
      aria-valuetext={valueText}
      aria-orientation="vertical"
      title={`${label}: ${valueText}`}
      className="relative w-10 flex-1 touch-none cursor-ns-resize rounded-[2px] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-[var(--accent)]"
    >
      <div className="absolute inset-y-0 inset-x-1 rounded-[2px] bg-[var(--display)] shadow-[var(--stp-relief-down)]" />
      <div className="absolute inset-y-2 inset-x-0">
        <div className="absolute inset-x-4 bottom-0 rounded-[1px] bg-[var(--foreground)]" style={{ height: position }} />
        <div className="absolute inset-x-0 h-4 translate-y-1/2 rounded-[2px]" style={{ bottom: position, background: "var(--dfx-on-grad)", boxShadow: "var(--stp-relief-up)" }}>
          <div className="absolute inset-x-1 top-1/2 h-px bg-[var(--muted)]" />
        </div>
      </div>
    </div>
  );
}
