// How the build gets the UI's packages. A worktree's ui/node_modules is often a link to the main
// checkout's (CLAUDE.md), and npm ci through that link empties the main checkout's folder: it did
// on 2026-12-03, under `npm run installer`. So a linked folder is used as it is.
import { lstatSync } from 'node:fs'
import { join } from 'node:path'

/** The command that installs ui/'s packages, or null when ui/node_modules links to another checkout's. */
export function uiInstall(ui) {
  const modules = lstatSync(join(ui, 'node_modules'), { throwIfNoEntry: false })
  return modules?.isSymbolicLink() ? null : ['npm', ['--prefix', ui, 'ci']]
}
