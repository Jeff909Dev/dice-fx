import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { layoutScale, middleTruncate } from "../domain/middle-truncate";

let measureContext: CanvasRenderingContext2D | null | undefined;

/** Drawn width of `text` in a CSS `font`. */
export function textWidth(text: string, font: string): number {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) return 0;
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

/** The name cut in its middle to the width it gets; screen readers and the tooltip keep the full name. */
export function LoopName({ name, className = "flex-1 text-[11px] text-[var(--muted)]" }: { name: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ width: number; font: string } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const cs = getComputedStyle(el);
      setBox({ width: el.getBoundingClientRect().width, font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` });
    };
    const observer = new ResizeObserver(read);
    observer.observe(el);
    void document.fonts.ready.then(read);
    return () => observer.disconnect();
  }, []);
  // How much wider the page draws this font than the canvas measures it (layoutScale): 1 where they agree.
  const [scale, setScale] = useState(1);
  // The whole pixels the box has, the width its clientWidth and the native ellipsis go by.
  const shown = box ? middleTruncate(name, Math.floor(box.width), (s) => textWidth(s, box.font) * scale) : name;
  const shownRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const text = shownRef.current;
    if (!box || !el || !text) return;
    // What the page laid out: the text's own box, or all the box overflows by when WebKit's ellipsis has cut it.
    const laidOut = Math.max(text.getBoundingClientRect().width, el.scrollWidth > el.clientWidth ? el.scrollWidth : 0);
    const next = layoutScale(scale, textWidth(shown, box.font), laidOut);
    if (next !== null) setScale(next);
  }, [box, shown, scale]);
  return (
    <span ref={ref} data-loop-name={name} title={name} className={`relative min-w-0 truncate ${className}`}>
      <span ref={shownRef} aria-hidden="true">{shown}</span>
      <span className="sr-only">{name}</span>
    </span>
  );
}
