#!/usr/bin/env node
// npm run plugin:test: configure (once), build DiceFxTests and run it.
// Extra arguments go to the binary: `npm run plugin:test -- classifier`.
import { execFileSync } from 'node:child_process'
import { buildTests } from './dice-fx-tests.mjs'

const bin = buildTests()
try {
  execFileSync(bin, process.argv.slice(2), { stdio: 'inherit' })
} catch (e) {
  process.exit(e.status ?? 1)
}
