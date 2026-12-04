const ELLIPSIS = "…";
const HEAD_END = /[\s_.-]+$/;
const TAIL_START = /^[\s_.-]+/;

/**
 * Shortens `text` to fit `maxWidth` by cutting its middle, so the end of a
 * loop name (what tells `…rustic_kick` from `…rustic_hat`) stays visible.
 * The tail keeps twice the characters of the head, and separators next to
 * the ellipsis go. `measure` returns the drawn width of a string.
 */
export function middleTruncate(text: string, maxWidth: number, measure: (s: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  for (let kept = text.length - 1; kept > 0; kept--) {
    const headLength = Math.floor(kept / 3);
    const head = text.slice(0, headLength).replace(HEAD_END, "");
    const tail = text.slice(text.length - (kept - headLength)).replace(TAIL_START, "");
    const candidate = head + ELLIPSIS + tail;
    if (measure(candidate) <= maxWidth) return candidate;
  }
  return ELLIPSIS;
}

/**
 * The scale the next fit puts on the canvas measure, from the string the page just showed: what the
 * canvas measured for it and what the page laid out. WKWebView's canvas can measure narrower than it
 * draws (Geist's variable font at weight 600 in the inspector's h2), so the fit learns the ratio and
 * never lowers it; null when the page drew no wider than the scale already allows.
 */
export function layoutScale(scale: number, measured: number, laidOut: number): number | null {
  if (!(measured > 0)) return null;
  const ratio = laidOut / measured;
  return ratio > scale * (1 + 1e-4) ? ratio : null;
}
