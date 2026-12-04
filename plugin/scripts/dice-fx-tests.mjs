// DiceFxTests, configured once and built: the binary `npm run plugin:test` runs, and the
// `--process` CLI the demos are printed and checked with (plugin/tests/Cli.h).
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { cpus } from 'node:os'

const PLUGIN_DIR = new URL('..', import.meta.url).pathname
const BUILD_DIR = join(PLUGIN_DIR, 'build')
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })

/** Builds DiceFxTests (fetching JUCE and configuring the first time) and returns its path. */
export function buildTests() {
  if (!existsSync(join(PLUGIN_DIR, 'JUCE/CMakeLists.txt'))) run('node', [join(PLUGIN_DIR, 'scripts/setup-juce.mjs')])
  if (!existsSync(join(BUILD_DIR, 'CMakeCache.txt')))
    run('cmake', ['-S', PLUGIN_DIR, '-B', BUILD_DIR, '-DCMAKE_BUILD_TYPE=Release'])
  run('cmake', ['--build', BUILD_DIR, '--config', 'Release', '--target', 'DiceFxTests', '-j', String(cpus().length)])
  return join(BUILD_DIR, 'tests/DiceFxTests')
}
