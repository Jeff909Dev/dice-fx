// Twin of plugin/resources/icon/mark.svg: a frame around a dial, its pointer up and to the right.
import { PRODUCT_NAME } from "../domain/product";

export function DiceFxMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role="img"
      aria-label={PRODUCT_NAME}
    >
      <rect x="2" y="2" width="16" height="16" rx="3" strokeWidth="2" />
      <circle cx="10" cy="10" r="4" strokeWidth="1.7" />
      <path d="M10 10l2.6-2.6" strokeWidth="1.7" />
    </svg>
  );
}
