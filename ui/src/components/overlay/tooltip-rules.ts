import type { HostHover } from "@shared/contract";

/**
 * When the tooltip shows, moves on and goes: the rules of tooltip-layer.tsx, over any
 * element type `E`, so they run without a page. The layer turns what the page hears into these
 * calls and draws what they decide.
 *
 * The mouse resting on a control, or the keyboard focusing it, shows its tooltip after
 * SHOW_DELAY_MS; the next control reached within WARM_MS of one shown shows its own at once. A
 * press, the wheel or Escape closes it, and that control stays quiet until the mouse or the focus
 * leaves it. The mouse is WebKit's pointerover in a key window, and the editor's dfx_hover in one
 * that is not (juce.ts HostHover): both go through over() and left(), so the same rules hold.
 */

/** How long the mouse or the focus rests on a control before its tooltip shows. */
export const SHOW_DELAY_MS = 450;
/** Once a tooltip has shown, the next control reached this soon shows its own at once. */
export const WARM_MS = 300;

export type Source = "pointer" | "focus";
/** What the layer draws: nothing, nothing yet (a tooltip on its way), or `text` on `el`. */
export type Tip<E> = { phase: "idle" } | { phase: "pending" } | { phase: "shown"; el: E; text: string };

export type TooltipIo<E> = {
  /** `el`'s tooltip is on its way: its native one must stop. Returns the text to show. */
  take: (el: E) => string;
  /** `el` is done with; `text` is the title to give back, null when React took it away meanwhile. */
  release: (el: E, text: string | null) => void;
  draw: (tip: Tip<E>) => void;
  /** The element whose tooltip the mouse at `x`, `y` of the page shows, or null. */
  at: (x: number, y: number) => E | null;
};

export function createTooltipRules<E>(io: TooltipIo<E>) {
  let taken: { el: E; text: string | null; source: Source } | null = null;
  let phase: Tip<E>["phase"] = "idle";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warmUntil = 0;
  // The element a press, the wheel or Escape closed: it shows nothing until the mouse or the focus leaves it.
  let quiet: E | null = null;

  const release = () => {
    if (!taken) return;
    const { el, text } = taken;
    taken = null;
    io.release(el, text);
  };

  const show = () => {
    if (!taken?.text) return hide(false);
    phase = "shown";
    io.draw({ phase, el: taken.el, text: taken.text });
  };

  /** `warm`: the mouse or the focus moved on, so the next control within WARM_MS shows at once. */
  function hide(warm: boolean) {
    clearTimeout(timer);
    warmUntil = warm && phase === "shown" ? performance.now() + WARM_MS : 0;
    release();
    if (phase !== "idle") {
      phase = "idle";
      io.draw({ phase });
    }
  }

  const enter = (el: E, source: Source) => {
    if (el === quiet) return;
    if (taken?.el === el) {
      taken.source = source;
      return;
    }
    const warm = phase === "shown" || performance.now() < warmUntil;
    hide(true);
    taken = { el, text: io.take(el), source };
    if (warm) return show();
    phase = "pending";
    io.draw({ phase });
    timer = setTimeout(show, SHOW_DELAY_MS);
  };

  const dismiss = (under: E | null) => {
    const was = taken?.el ?? null;
    hide(false);
    quiet = under ?? was;
  };

  /** The mouse, with no button held, over `el`, the element whose tooltip it shows, or over none. */
  const over = (el: E | null) => {
    if (quiet && el !== quiet) quiet = null;
    if (el) enter(el, "pointer");
    else if (taken?.source === "pointer") hide(true);
  };

  /** The mouse left the window. */
  const left = () => {
    quiet = null;
    if (taken?.source === "pointer") hide(false);
  };

  return {
    /** The element whose tooltip is on its way or shown: its title is empty meanwhile, and it still counts as titled. */
    taken: (): E | null => taken?.el ?? null,
    over,
    /** A button held (a knob or a step drag): never a tooltip. */
    held: () => hide(false),
    left,
    /** The editor's word on the mouse: a mouse resting at that point, its buttons up, or gone from the web view. */
    hover: (at: HostHover) => (at === null ? left() : over(io.at(at.x, at.y))),
    /** The keyboard focus, visible, on something whose tooltip `el` shows, or none. */
    focus(el: E | null) {
      if (quiet && el !== quiet) quiet = null;
      if (el) enter(el, "focus");
    },
    /** The focus left a node; `holds` says whether an element holds it. */
    blur(holds: (el: E) => boolean) {
      if (quiet && holds(quiet)) quiet = null;
      if (taken?.source === "focus" && holds(taken.el)) hide(true);
    },
    /** A press or a wheel turn: the tooltip goes, and the element under it, `under` or the one it was on, stays quiet. */
    dismiss,
    escape() {
      if (phase !== "idle") dismiss(null);
    },
    /** A scroll, a resize, the window's blur, or the element gone from the page. */
    gone: () => hide(false),
    /** React gave the taken element a new title, `text`, the one to show and give back; or took it away (null). */
    retitle(text: string | null) {
      if (!taken) return;
      taken.text = text;
      if (text === null) return hide(false);
      if (phase === "shown") io.draw({ phase, el: taken.el, text });
    },
    stop() {
      clearTimeout(timer);
      release();
    },
  };
}
