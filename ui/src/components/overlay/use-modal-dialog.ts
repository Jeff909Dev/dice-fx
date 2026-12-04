import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Ported from Stepista 2.0.2 (`overlay/use-modal-dialog.ts`): focus moves in on open, unless a
 * control inside took it first (a click or a key as it opens), Tab wraps inside, Escape and the
 * backdrop close. However it closes, focus goes back to what opened it: what had the focus then,
 * or `returnFocusRef` when nothing had it (a click does not focus a button in WebKit) or that is
 * gone. The dialog is mounted to open and unmounted to close.
 *
 * `veil` is the black of the backdrop over the page, 0.55 for 55 %.
 */
export function useModalDialog({ onClose, returnFocusRef, veil }: { onClose: () => void; returnFocusRef: RefObject<HTMLElement | null>; veil: number }): {
  dialogRef: RefObject<HTMLDivElement | null>;
  initialFocusRef: RefObject<HTMLButtonElement | null>;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  /** The backdrop's props: its veil, and a press on it closes. */
  backdrop: { "aria-hidden": true; style: CSSProperties; onPointerDown: (e: PointerEvent<HTMLDivElement>) => void };
} {
  const dialogRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const focused = document.activeElement;
    const opener = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    const fallback = returnFocusRef.current;
    const raf = requestAnimationFrame(() => {
      if (!dialogRef.current?.contains(document.activeElement)) initialFocusRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      // After the whole unmount: an app behind that the dialog made inert takes focus again by then.
      queueMicrotask(() => (opener?.isConnected ? opener : fallback)?.focus({ preventScroll: true }));
    };
  }, [returnFocusRef]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const backdrop = {
    "aria-hidden": true as const,
    style: { backgroundColor: `rgb(0 0 0 / ${veil})` },
    // Without preventDefault the press would go on to move the focus to the body, after the dialog gave it back.
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      onClose();
    },
  };

  return { dialogRef, initialFocusRef, onKeyDown, backdrop };
}
