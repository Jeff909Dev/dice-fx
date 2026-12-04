import { useEffect, useRef, type KeyboardEvent } from "react";
import { Button } from "./button";

type InlineConfirmProps = {
  /** "Delete Deep House?": what the row says, and the group's name. */
  question: string;
  /** The choice that destroys: "Delete", "Remove". */
  confirm: string;
  onKeep: () => void;
  onConfirm: () => void;
  /** An item of a list, such as a kit in KITS, or a block, such as the row under a pack's buttons. */
  as?: "li" | "div";
  className?: string;
} & { [data: `data-${string}`]: string };

/**
 * A question in place of what it would destroy, as KITS asks before deleting a kit and the PACKS
 * drawer before removing a pack: "Remove Deep House Toolkit? Keep / Remove". Keep has the focus, so
 * Enter or Space keeps; Escape keeps too and goes no further, so the popover or the drawer around
 * it stays open.
 */
export function InlineConfirm({ question, confirm, onKeep, onConfirm, as: Tag = "div", className = "", ...data }: InlineConfirmProps) {
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => keepRef.current?.focus({ preventScroll: true }), []);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onKeep();
  };
  return (
    <Tag {...data} role="group" aria-label={question} onKeyDown={onKeyDown} className={`flex h-8 items-center gap-2 ${className}`}>
      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--foreground)]">{question}</span>
      <Button ref={keepRef} size="xs" onClick={onKeep} title={`Cancel: ${confirm.toLowerCase()} nothing (Escape)`}>
        Keep
      </Button>
      <Button size="xs" onClick={onConfirm} title={question.replace(/\?$/, "")} style={{ color: "#f87171" }}>
        {confirm}
      </Button>
    </Tag>
  );
}
