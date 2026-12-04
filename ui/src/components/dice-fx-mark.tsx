// Twin of plugin/resources/icon/mark.svg.
export function DiceFxMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} role="img" aria-label="Dice FX">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M5.5 2h9a3.5 3.5 0 0 1 3.5 3.5v9a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 2 14.5v-9A3.5 3.5 0 0 1 5.5 2zM4.5 6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM4.5 10a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM4.5 14a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM8.5 10a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM8.5 14a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0zM12.5 14a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0z"
      />
    </svg>
  );
}
