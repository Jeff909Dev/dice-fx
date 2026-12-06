// The action that deals STEP FX a new pattern, which used to be a dice. Three directions were
// proposed: A, two rings in a blend (BLEND); B, a shuffle (SHUFFLE); C, a new idea (NEW IDEA). B is
// the one in use. Each gives the action its label and its icon. NEW_PATTERN picks one, and
// STEP FX's icon button reads it for its icon, its accessible name and its tooltip, so changing
// direction is changing that line. Every label is New pattern: the action deals a fresh pattern, it
// never reorders the painted steps, and an empty grid would have nothing to shuffle. The command
// keeps its name, step.dice, as every internal id does.
import { IconBlend, IconIdea, IconShuffle } from "../icons";

const DIRECTIONS = {
  blend: { label: "New pattern", Icon: IconBlend },
  shuffle: { label: "New pattern", Icon: IconShuffle },
  idea: { label: "New pattern", Icon: IconIdea },
} as const;

export const NEW_PATTERN = DIRECTIONS.shuffle;
