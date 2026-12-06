/**
 * Geometric thin-stroke icons on a 20x20 viewBox (Stepista design rules: no
 * icon libraries). The stroke scales inversely with `size` so it stays
 * ~1.5 device-independent px at any size, as Stepista's chevron does.
 */
type IconProps = { size?: number; className?: string };

function Svg({ size = 20, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={(1.5 * 20) / size}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 7.5 10 12.5 15 7.5" />
  </Svg>
);

export const IconPrev = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.5 4.5 7 10l5.5 5.5" />
  </Svg>
);

export const IconNext = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7.5 4.5 13 10l-5.5 5.5" />
  </Svg>
);

/** An anchor: the lane the other tonal lanes are weighed against. */
export const IconAnchor = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10" cy="4.5" r="1.75" />
    <path d="M10 6.25V17M6.5 9h7" />
    <path d="M4 12a6 5 0 0 0 12 0" />
  </Svg>
);

/**
 * Two overlapping rings, two tracks in a blend: direction A of the action that deals a new pattern
 * (step-fx/new-pattern.ts).
 */
export const IconBlend = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 10a4.6 4.6 0 1 1 -9.2 0a4.6 4.6 0 1 1 9.2 0M17.2 10a4.6 4.6 0 1 1 -9.2 0a4.6 4.6 0 1 1 9.2 0" />
  </Svg>
);

/**
 * Two crossing arrows, a shuffle's: direction B, the new pattern button's. Each arrowhead is 3 units
 * deep and sits on its own tail, clear of the diagonals, so at 14 px on a 1x screen (2.1 px) the
 * arrows still read as arrows.
 */
export const IconShuffle = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 6h2.5l8 8h4M2.5 14h2.5l2.4-2.4M10.6 8.4 13 6h4M14 3l3 3-3 3M14 11l3 3-3 3" />
  </Svg>
);

/** A spark and a plus, a new idea's: direction C. */
export const IconIdea = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 3c.6 3.4 1.5 4.3 5 5-3.5.7-4.4 1.6-5 5-.6-3.4-1.5-4.3-5-5 3.5-.7 4.4-1.6 5-5z" />
    <path d="M15 13v4M13 15h4" />
  </Svg>
);

export const IconUndo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7.5 5 4 8.5 7.5 12" />
    <path d="M4 8.5h7.5a4.5 4.5 0 0 1 0 9H9" />
  </Svg>
);

export const IconRedo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.5 5 16 8.5 12.5 12" />
    <path d="M16 8.5H8.5a4.5 4.5 0 0 0 0 9H11" />
  </Svg>
);

export const IconPlay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 4.5v11l9-5.5z" fill="currentColor" />
  </Svg>
);

export const IconPause = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5.5" y="4.5" width="3" height="11" rx="0.75" fill="currentColor" />
    <rect x="11.5" y="4.5" width="3" height="11" rx="0.75" fill="currentColor" />
  </Svg>
);

export const IconStop = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5.5" y="5.5" width="9" height="9" rx="1" fill="currentColor" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 4.5v11M4.5 10h11" />
  </Svg>
);

export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
  </Svg>
);

export const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 6.5V15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H9.5L8 5H4a1 1 0 0 0-1 1.5Z" />
  </Svg>
);

export const IconDuplicate = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6.5" y="6.5" width="10" height="10" rx="1.5" />
    <path d="M13.5 3.5h-9a1 1 0 0 0-1 1v9" />
  </Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6h12M8 6V4.5h4V6M5.5 6l.8 10h7.4l.8-10" />
  </Svg>
);

export const IconRescan = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" />
    <path d="M15.5 4v3.5H12" />
  </Svg>
);

export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="9" r="4.5" />
    <path d="m12.5 12.5 3.5 3.5" />
  </Svg>
);

export const IconSave = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 4h9l2 2v9.5a.5.5 0 0 1-.5.5h-10a.5.5 0 0 1-.5-.5Z" />
    <path d="M7 4v3.5h5V4M7 16v-4.5h6V16" />
  </Svg>
);

export const IconOpen = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 15V5.5a1 1 0 0 1 1-1h3.5L9 6h6a1 1 0 0 1 1 1v1.5" />
    <path d="M3 15l2.2-5.6a1 1 0 0 1 .9-.6H17l-2.3 6.2H3" />
  </Svg>
);

/** Clips laid out on three tracks: the Arrangement view. */
export const IconArrange = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 5.5h6M11 5.5h6M6 10h8M3 14.5h4M9 14.5h8" />
  </Svg>
);

/** A favorite: filled when the loop is one. */
export const IconStar = ({ filled = false, ...p }: IconProps & { filled?: boolean }) => (
  <Svg {...p}>
    <path d="M10 3.1 11.94 7.93l5.19.35-3.99 3.34 1.27 5.05L10 13.9l-4.41 2.77 1.27-5.05-3.99-3.34 5.19-.35Z" fill={filled ? "currentColor" : "none"} />
  </Svg>
);

/** A ban: a circle struck through. */
export const IconBan = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="6.5" />
    <path d="m5.4 5.4 9.2 9.2" />
  </Svg>
);

/** A kit: lanes saved together, a row each. */
export const IconKit = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 5.5h1.5M8 5.5h8.5M3.5 10h1.5M8 10h8.5M3.5 14.5h1.5M8 14.5h8.5" />
  </Svg>
);

/** STEP FX: a row of steps, two of them painted when `lit` (the lane has a pattern). */
export const IconSteps = ({ lit = false, ...p }: IconProps & { lit?: boolean }) => (
  <Svg {...p}>
    <rect x="2.5" y="6" width="3.5" height="8" rx="0.5" />
    <rect x="8.25" y="6" width="3.5" height="8" rx="0.5" fill={lit ? "currentColor" : "none"} />
    <rect x="14" y="6" width="3.5" height="8" rx="0.5" fill={lit ? "currentColor" : "none"} />
  </Svg>
);

/** KEEP: a raised open hand, the lane's loop stays where it is. */
export const IconHand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 12V5.5a1.5 1.5 0 0 1 3 0V9.5" />
    <path d="M9.5 9V3.5a1.5 1.5 0 0 1 3 0V9.5" />
    <path d="M12.5 9.5V4.5a1.5 1.5 0 0 1 3 0V10" />
    <path d="M15.5 10V7a1.5 1.5 0 0 1 3 0v5.5c0 3.3-2.5 5.5-5.8 5.5H11.5c-2 0-3.2-.8-4.3-2L3.4 12.4a1.4 1.4 0 0 1 2.1-1.8L6.5 12" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
  </Svg>
);
