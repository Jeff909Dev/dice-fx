#!/usr/bin/env node
// npm run host:check: the plugin as a DAW sees it, with no window and without Ableton Live.
//
// 1. Builds the plugin (build-plugin.mjs) and DiceFxHostCheck, then loads the VST3 through JUCE's
//    headless VST3 host at 44.1 and 48 kHz, in blocks of 512 and 333: the name, the 49 parameters
//    against shared/golden/params.json, the reported latency against PITCH's and against where an
//    impulse comes out (SINGLE at INIT, PITCH at +7 st, STEP), BYPASS through the host's bypass
//    parameter, and a state round trip with the step grid (plugin/tools/host-check/HostCheck.cpp).
// 2. Runs `auval -v aufx Dcfx Stpa` on the AU just built. auval only finds an AU in a Components
//    folder, so the build goes into ~/Library/Audio/Plug-Ins/Components for the check, and whatever
//    was there before is put back afterwards, when the check fails too. A run that died half way is
//    undone by the next one (see auSlot).
//
// Prints one table and exits 1 when any check fails.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, cpus } from 'node:os'
import { NAME } from '../../shared/product.mjs'
import { PLUGIN, buildDir, bundles } from './artefacts.mjs'
import { buildId } from './build-id.mjs'

const ROOT = join(PLUGIN, '..')
const BUILD = buildDir(false)
const BUNDLES = bundles(false)
const LOG = join(BUILD, 'host-check')

const run = (cmd, argv) => {
  console.log(`  > ${cmd} ${argv.join(' ')}`)
  execFileSync(cmd, argv, { stdio: 'inherit' })
}
const step = (title) => console.log(`\n=== ${title} ===\n`)

step('Build')
run('node', [join(PLUGIN, 'scripts/build-plugin.mjs')])
run('cmake', ['--build', BUILD, '--config', 'Release', '--target', 'DiceFxHostCheck', '-j', String(cpus().length)])

step('VST3 in a headless host')
const rows = []
const host = spawnSync(join(BUILD, 'host-check/DiceFxHostCheck'), [BUNDLES.vst3, join(ROOT, 'shared/golden/params.json')], { encoding: 'utf8' })
for (const line of host.stdout.split('\n').filter((l) => l.startsWith('{'))) rows.push(JSON.parse(line))
// Exit 1 means a check failed; anything else (a crash, a bad argument) stopped it half way.
if (host.status !== 0 && host.status !== 1)
  rows.push({ check: 'DiceFxHostCheck ran to the end', config: 'all', ok: false, value: `exit ${host.status ?? host.signal}: ${host.stderr.trim().split('\n').pop()}` })
console.log(`  ${rows.length} results`)

step('AU through auval')
rows.push(auval())

step('Results')
printTable(rows)
const failed = rows.filter((r) => !r.ok)
console.log(failed.length ? `\n${failed.length} of ${rows.length} results FAILED\n` : `\nAll ${rows.length} results passed\n`)
process.exit(failed.length ? 1 : 0)

// ---------------------------------------------------------------------------------------------

/** `auval -v aufx Dcfx Stpa` on this build's AU, installed for the check only. */
function auval() {
  const row = { check: 'auval -v aufx Dcfx Stpa', config: 'all', ok: false, value: '' }
  let slot = null
  try {
    slot = auSlot()
    slot.install(BUNDLES.au)
    const result = spawnSync('auval', ['-v', 'aufx', 'Dcfx', 'Stpa'], { encoding: 'utf8' })
    mkdirSync(LOG, { recursive: true })
    writeFileSync(join(LOG, 'auval.log'), result.stdout + result.stderr)
    const verdict = (result.stdout.match(/^.*AU VALIDATION (SUCCEEDED|FAILED).*$/m) ?? [`no verdict, auval ended with ${result.status ?? result.signal}`])[0].trim()
    row.ok = result.status === 0 && verdict.includes('SUCCEEDED')
    row.value = `${verdict} (plugin/build/host-check/auval.log)`
  } catch (e) {
    row.value = e.message
  } finally {
    slot?.restore()
  }
  console.log(`  ${row.value}`)
  return row
}

/**
 * The user's AU slot, ~/Library/Audio/Plug-Ins/Components/<name>.component, lent to the check.
 * Its bookkeeping lives in ~/Library/Caches/<name>/host-check, on the same volume, so each move is
 * a rename: `lock` (a directory, mkdir is atomic) keeps two checks apart, `saved.component` is what
 * was installed before and `ours` names the copy this check installed ("installing" while ditto
 * copies, then its inode). A run that died half way left some of these, and the next run undoes it
 * before anything else: it removes the installed copy only if `ours` still names it, then moves
 * `saved.component` back, or drops it if a newer copy was installed since.
 */
function auSlot() {
  const installed = join(homedir(), `Library/Audio/Plug-Ins/Components/${NAME}.component`)
  const dir = join(homedir(), `Library/Caches/${NAME}/host-check`)
  const lock = join(dir, 'lock')
  const saved = join(dir, 'saved.component')
  const ours = join(dir, 'ours')
  const inode = (path) => (existsSync(path) ? String(statSync(path).ino) : '')
  // macOS finds AUs through AudioComponentRegistrar, which caches; it relaunches on demand.
  const refresh = () => spawnSync('killall', ['-9', 'AudioComponentRegistrar'], { stdio: 'ignore' })

  mkdirSync(dir, { recursive: true })
  try {
    mkdirSync(lock)
  } catch {
    const pidFile = join(lock, 'pid')
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0
    let alive = pid > 0
    try {
      if (alive) process.kill(pid, 0)
    } catch (e) {
      alive = e.code !== 'ESRCH'
    }
    if (alive) throw new Error(`another host check (pid ${pid}) has the AU slot`)
  }
  writeFileSync(join(lock, 'pid'), String(process.pid))

  const undo = () => {
    const mine = existsSync(ours) ? readFileSync(ours, 'utf8') : null
    if (mine === 'installing' || (mine && mine === inode(installed))) rmSync(installed, { recursive: true, force: true })
    rmSync(ours, { force: true })
    if (existsSync(saved)) {
      if (existsSync(installed)) rmSync(saved, { recursive: true, force: true })
      else renameSync(saved, installed)
    }
  }
  undo()
  // A Ctrl-C reaches auval too; the restore below still runs before this process ends.
  const keepGoing = () => {}
  process.on('SIGINT', keepGoing).on('SIGTERM', keepGoing)

  return {
    install(bundle) {
      if (existsSync(installed)) renameSync(installed, saved)
      mkdirSync(join(installed, '..'), { recursive: true })
      writeFileSync(ours, 'installing')
      execFileSync('ditto', [bundle, installed])
      writeFileSync(ours, inode(installed))
      refresh()
      console.log(`  installed for the check: ${installed}`)
    },
    restore() {
      undo()
      refresh()
      rmSync(lock, { recursive: true, force: true })
      process.off('SIGINT', keepGoing).off('SIGTERM', keepGoing)
      console.log(existsSync(installed) ? `  put back the ${NAME}.component that was installed before` : '  removed it: none was installed before')
    },
  }
}

/** One line per check; a column per sample rate, with one value when both block sizes agree. */
function printTable(rows) {
  const checks = [...new Set(rows.map((r) => r.check))]
  const rates = ['44.1 kHz', '48.0 kHz']
  const cell = (check, rate) => {
    const mine = rows.filter((r) => r.check === check && (r.config === 'all' || r.config.startsWith(rate)))
    if (mine.length && mine.every((r) => r.config === 'all')) return mine[0].value
    const values = [...new Set(mine.map((r) => r.value))]
    return values.length === 1 ? values[0] : mine.map((r) => `${r.config.split(' · ')[1]}: ${r.value}`).join(' | ')
  }
  const table = checks.map((check) => {
    const ok = rows.filter((r) => r.check === check).every((r) => r.ok)
    const all = rows.find((r) => r.check === check).config === 'all'
    return [ok ? 'ok' : 'FAIL', check, ...(all ? [cell(check, rates[0]), ''] : rates.map((rate) => cell(check, rate)))]
  })
  const head = ['', 'check', `${rates[0]} (blocks 512 and 333)`, `${rates[1]} (blocks 512 and 333)`]
  const widths = head.map((h, i) => Math.max(h.length, ...table.map((r) => r[i].length)))
  const line = (r) => r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()
  console.log(`${NAME} ${buildId().label}\n`)
  console.log(line(head))
  console.log(line(widths.map((w) => '-'.repeat(w))))
  for (const r of table) console.log(line(r))
}
