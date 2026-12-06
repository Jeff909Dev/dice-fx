// The product's visible name (shared/product.json), for the Node scripts: the build, the installer,
// the host check, the demos and the visible-name checks. The UI reads the same file
// (ui/src/domain/product.ts), and so does CMake (plugin/CMakeLists.txt).
import { readFileSync } from 'node:fs'

export const PRODUCT = JSON.parse(readFileSync(new URL('./product.json', import.meta.url), 'utf8'))

// The name ends up in file names, a shell script and a plist, so it stays plain.
if (!/^[A-Za-z0-9][A-Za-z0-9 .-]*$/.test(PRODUCT.name)) throw new Error(`shared/product.json: "${PRODUCT.name}" may only use letters, digits, spaces, dots and hyphens`)

/** What the product is called: its bundles, its window, its installer, its log folder. */
export const NAME = PRODUCT.name
/** The name in a file name with no spaces: the .pkg's. */
export const FILE_NAME = NAME.replaceAll(' ', '-')

/** The names and words no visible text may say: the product's previous names and neverSay. */
export const OLD_NAMES = [...PRODUCT.previous, ...PRODUCT.neverSay]

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * An old name however it is written: any case, its words joined by a space, a hyphen, an
 * underscore or nothing. "Old Name" also catches "OLD NAME", "old-name" and "OldName". Only whole
 * words count, and never one inside a dotted id: "dice" is not in "indices" nor in step.dice, the
 * command, which keeps its name.
 */
export const OLD_NAME = new RegExp(
  `(?<![A-Za-z0-9.])(?:${OLD_NAMES.map((n) => n.split(/\s+/).map(escape).join('[\\s_-]*')).join('|')})(?![A-Za-z0-9])`,
  'gi',
)

/** The old names `text` says, each once, as written there. */
export const oldNamesIn = (text) => [...new Set(String(text).match(OLD_NAME) ?? [])]

/** A text written for any name, with {name} filled in. */
export const fillNames = (text) => text.replaceAll('{name}', NAME)
