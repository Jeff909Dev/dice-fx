import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { onHostHover, type JuceGlobal } from "../../bridge/juce";
import { createTooltipRules } from "./tooltip-rules";

/**
 * A shared tooltip. Any element with a `title` shows it when the mouse
 * rests on it or the keyboard focuses it: a control gets its tooltip from its `title` alone. When it
 * shows and goes is tooltip-rules.ts; this layer feeds it the page's events and draws the result.
 *
 * Why not the native tooltip. JUCE's WKWebView (juce_WebBrowserComponent_mac.mm) sets nothing about
 * tooltips, and PluginEditor.cpp adds nothing: the subclass overrides only performKeyEquivalent:,
 * resignFirstResponder and acceptsFirstMouse:. So WebKit's own native tooltip is all there is. WebKit
 * reads the `title` under the mouse on each mouse move it takes and hands it to AppKit as a tooltip
 * of the whole web view, and it takes mouse moves only while the plugin window is the key window
 * (docs/architecture.md, shots-real). On this Mac (WebKit 21624, macOS 26.5) a probe found the page
 * unfocused (document.hasFocus() false) until its window was key. When the window is key, the native
 * tooltip waits for macOS's own delay, wears macOS's look, never shows on keyboard focus, and many
 * controls had no `title` at all. This layer follows WebKit's pointer events in a key window; in one
 * that is not, where WebKit gives the page no mouse move, the editor tells it where the mouse is
 * (juce.ts HostHover), and the control at that point is the one the mouse rests on.
 *
 * While its tooltip is pending or shown, an element's `title` is empty: an empty `title` stops the
 * native tooltip on that element and its ancestors, in WebKit and in Chromium. It comes back when
 * the tooltip goes.
 */

const GAP = 6;
const MARGIN = 8;
const TOOLTIP_ID = "ld-tooltip";

type View = { phase: "idle" } | { phase: "pending" } | { phase: "shown"; text: string; anchor: DOMRect };

const isTextEntry = (el: Element) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);

/** Above the anchor, centred on it; below when there is no room above; always inside the window. */
function place(anchor: DOMRect, width: number, height: number): { left: number; top: number } {
  const above = anchor.top - GAP - height;
  const top = above >= MARGIN ? above : anchor.bottom + GAP;
  const left = anchor.left + anchor.width / 2 - width / 2;
  return {
    left: Math.round(Math.min(Math.max(MARGIN, left), window.innerWidth - MARGIN - width)),
    top: Math.round(Math.min(Math.max(MARGIN, top), window.innerHeight - MARGIN - height)),
  };
}

export function TooltipLayer() {
  const [view, setView] = useState<View>({ phase: "idle" });
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    // The taken element's own aria-describedby, given back with its title.
    let describedBy: string | null = null;

    const rules = createTooltipRules<Element>({
      take: (el) => {
        describedBy = el.getAttribute("aria-describedby");
        const text = el.getAttribute("title") ?? "";
        el.setAttribute("title", "");
        el.setAttribute("aria-describedby", describedBy ? `${describedBy} ${TOOLTIP_ID}` : TOOLTIP_ID);
        observer.observe(el, { attributes: true, attributeFilter: ["title"] });
        observer.observe(document.body, { childList: true, subtree: true });
        return text;
      },
      release: (el, text) => {
        observer.disconnect();
        if (text !== null) el.setAttribute("title", text);
        if (describedBy === null) el.removeAttribute("aria-describedby");
        else el.setAttribute("aria-describedby", describedBy);
      },
      draw: (tip) => setView(tip.phase === "shown" ? { phase: "shown", text: tip.text, anchor: tip.el.getBoundingClientRect() } : tip),
      at: (x, y) => titled(document.elementFromPoint(x, y)),
    });

    const observer = new MutationObserver(() => {
      const el = rules.taken();
      if (!el) return;
      if (!el.isConnected) return rules.gone();
      const text = el.getAttribute("title");
      if (text === "") return;
      if (text !== null) el.setAttribute("title", "");
      rules.retitle(text);
    });

    /** The element whose tooltip `node` shows: the nearest with a `title`, where an empty one means none. */
    const titled = (node: EventTarget | null): Element | null => {
      const el = node instanceof Element ? node.closest("[title]") : null;
      return el && (el === rules.taken() || el.getAttribute("title")) ? el : null;
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      if (e.buttons !== 0) return rules.held();
      rules.over(titled(e.target));
    };
    const onPointerOut = (e: PointerEvent) => {
      // The mouse left the window.
      if (e.relatedTarget === null) rules.left();
    };
    const onPointerDown = (e: PointerEvent) => rules.dismiss(titled(e.target));
    const onWheel = (e: WheelEvent) => rules.dismiss(titled(e.target));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") rules.escape();
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || isTextEntry(target) || !target.matches(":focus-visible")) return;
      rules.focus(titled(target));
    };
    const onFocusOut = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Node) rules.blur((el) => el.contains(target));
    };
    const onGone = () => rules.gone();

    const listeners: [EventTarget, string, EventListener, AddEventListenerOptions][] = [
      [document, "pointerover", onPointerOver as EventListener, { capture: true }],
      [document, "pointerout", onPointerOut as EventListener, { capture: true }],
      [document, "pointerdown", onPointerDown as EventListener, { capture: true }],
      [document, "wheel", onWheel as EventListener, { capture: true, passive: true }],
      [document, "scroll", onGone, { capture: true, passive: true }],
      [document, "keydown", onKeyDown as EventListener, { capture: true }],
      [document, "focusin", onFocusIn as EventListener, {}],
      [document, "focusout", onFocusOut as EventListener, {}],
      [window, "resize", onGone, {}],
      [window, "blur", onGone, {}],
    ];
    for (const [target, type, fn, options] of listeners) target.addEventListener(type, fn, options);
    const backend = (window as unknown as { __JUCE__?: JuceGlobal }).__JUCE__?.backend;
    const stopHover = backend ? onHostHover(backend, rules.hover) : () => {};
    return () => {
      for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
      stopHover();
      rules.stop();
    };
  }, []);

  useLayoutEffect(() => {
    const box = boxRef.current;
    setPos(view.phase === "shown" && box ? place(view.anchor, box.offsetWidth, box.offsetHeight) : null);
  }, [view]);

  return createPortal(
    // `data-tooltip` says whether a tooltip is on its way, for the screenshots: a pending one is not at rest.
    <div data-tooltip={view.phase}>
      {view.phase === "shown" && (
        <div
          ref={boxRef}
          id={TOOLTIP_ID}
          role="tooltip"
          className="pointer-events-none fixed z-[100] w-max max-w-[280px] whitespace-pre-line rounded-[var(--stp-radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[12px] leading-[16px] text-[var(--foreground)]"
          style={{
            left: pos?.left ?? -9999,
            top: pos?.top ?? -9999,
            visibility: pos ? "visible" : "hidden",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,.06), 0 1px 0 #000",
          }}
        >
          {view.text}
        </div>
      )}
    </div>,
    document.body,
  );
}
