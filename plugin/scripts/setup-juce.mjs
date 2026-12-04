#!/usr/bin/env node
// Fetch JUCE from upstream at the pinned revision.
// Safe to rerun.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const JUCE_COMMIT = '501c07674e1ad693085a7e7c398f205c2677f5da'
const PLUGIN_DIR = new URL('..', import.meta.url).pathname
const JUCE_DIR = join(PLUGIN_DIR, 'JUCE')
const REMOTE = 'https://github.com/juce-framework/JUCE.git'

const git = (args) => execFileSync('git', ['-C', JUCE_DIR, ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim()
const hasCommit = () => {
  try { execFileSync('git', ['-C', JUCE_DIR, 'cat-file', '-e', `${JUCE_COMMIT}^{commit}`], { stdio: 'ignore' }); return true } catch { return false }
}

if (!existsSync(join(JUCE_DIR, '.git'))) {
  execFileSync('git', ['init', '--quiet', JUCE_DIR], { stdio: 'inherit' })
}

if (!hasCommit()) {
  console.log(`Fetching ${JUCE_COMMIT} from ${REMOTE}`)
  git(['fetch', '--quiet', '--depth=1', REMOTE, JUCE_COMMIT])
}

git(['-c', 'advice.detachedHead=false', 'checkout', '--quiet', JUCE_COMMIT])
const head = git(['rev-parse', 'HEAD'])
if (head !== JUCE_COMMIT) {
  console.error(`JUCE is at ${head}, expected ${JUCE_COMMIT}`)
  process.exit(1)
}
console.log(`JUCE ready at ${head}`)
