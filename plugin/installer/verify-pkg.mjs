#!/usr/bin/env node
// Usage: node plugin/installer/verify-pkg.mjs <pkg> [--signed] [--keep]
//
// Expands the installer and checks what it would install: both slices in every binary, a valid
// signature on every bundle, the web UI inside each bundle, the build id of this checkout's HEAD in
// every bundle (build-id.mjs), and the syntax of every install script.
// Every name a person sees in it is shared/product.json's and never an old one: the .pkg's file
// name, the installer's title, choices and texts, and each bundle's name, AU name and page title.
// `npm run installer` runs it on each build, so the .pkg it checks is the one this checkout just
// built. Exits 1 if any check fails.
// --signed adds the checks of a notarized build: a Developer ID Application signature with the
// hardened runtime and a secure timestamp on every bundle, a Developer ID Installer signature on
// the .pkg, its stapled ticket, and Gatekeeper (spctl) accepting the .pkg and every bundle.
// The expanded copy goes to a fresh folder under $TMPDIR; --keep leaves it there.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { FILE_NAME, NAME, oldNamesIn } from '../../shared/product.mjs'
import { buildId, commitCount } from '../scripts/build-id.mjs'
import { COMPONENTS, pkgFile } from './components.mjs'
import { files, isMachO } from './macho.mjs'

const pkg = process.argv[2]
if (!pkg || !existsSync(pkg)) {
  console.error('usage: verify-pkg.mjs <pkg> [--signed] [--keep]')
  process.exit(2)
}
const SIGNED = process.argv.includes('--signed')
const work = mkdtempSync(join(tmpdir(), 'dicefx-pkg-'))
const expanded = join(work, 'expanded')

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const results = []
const check = (name, fn) => {
  try {
    results.push({ ok: true, name, detail: fn() ?? '' })
  } catch (e) {
    results.push({ ok: false, name, detail: String(e.stderr || e.message).trim() })
  }
}

// Signed by a Developer ID Application certificate that Apple issued: Apple's anchor, the Developer
// ID intermediate and the Developer ID Application leaf, by their certificate extensions.
const DEVELOPER_ID =
  'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
// codesign -dvv, spctl and stapler report on stderr.
const report = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}`.trim() }
}
const gatekeeper = (type, path) => {
  const { ok, text } = report('spctl', ['--assess', '-vv', '--type', type, path])
  if (!ok || !text.includes('source=Notarized Developer ID')) throw new Error(text.split('\n').join(' | '))
  return text.match(/source=.*/)[0]
}

// The build this checkout makes (build-id.mjs): every bundle must say it, in its Info.plist and in the
// code that hands it to the page. The number must be the commits up to the commit it names.
const BUILD = buildId()
check(`build ${BUILD.label}: its number counts the commits up to ${BUILD.commit}`, () => {
  const counted = commitCount(BUILD.commit.replace(/-dirty$/, ''))
  if (counted !== BUILD.number) throw new Error(`${counted} commits up to ${BUILD.commit}`)
})
const plistValue = (plist, key) => sh('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]).trim()
/** The AU version code of "1.0.0": major << 16 | minor << 8 | patch, each part under 256. */
const auVersionCode = (version) => {
  const parts = version.split('.').map(Number)
  if (parts.length !== 3 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) throw new Error(`${version} has no AU version code`)
  return (parts[0] << 16) | (parts[1] << 8) | parts[2]
}

check('installer -pkginfo', () => sh('installer', ['-pkginfo', '-pkg', pkg]).trim().split('\n').join(' | '))
check('installer -dominfo', () => sh('installer', ['-dominfo', '-pkg', pkg]).trim().split('\n').join(' | '))
check('pkgutil --expand-full', () => void sh('pkgutil', ['--expand-full', pkg, expanded]))

/** Fails when `text` says an old name or, given `want`, does not say it. Returns its first line. */
const names = (text, want) => {
  const first = text.trim().split('\n')[0].slice(0, 80)
  const old = oldNamesIn(text)
  if (old.length) throw new Error(`says ${old.join(', ')}: ${first}`)
  if (want && !text.includes(want)) throw new Error(`does not say ${want}: ${first}`)
  return first
}
check(`names: the .pkg's file name says ${NAME}`, () => names(basename(pkg), NAME))
check(`names: the installer's title says ${NAME}, its choices no old name`, () => {
  const distribution = readFileSync(join(expanded, 'Distribution'), 'utf8')
  const shown = [...distribution.matchAll(/<title>([^<]*)<\/title>|\b(?:title|description)="([^"]*)"/g)].map((m) => m[1] ?? m[2])
  names(shown.join('\n'))
  return names(shown[0] ?? 'no <title>', NAME)
})
for (const text of ['welcome.txt', 'readme.txt', 'conclusion.txt'])
  check(`names: Resources/${text} says ${NAME}, no old name`, () => names(readFileSync(join(expanded, 'Resources', text), 'utf8'), NAME))

for (const c of COMPONENTS) {
  const dir = join(expanded, pkgFile(c))
  const payload = join(dir, 'Payload', c.payload)
  check(`${c.id}: payload ${c.payload}`, () => void statSync(payload))
  if (!existsSync(payload)) continue

  const binaries = files(payload).filter(isMachO)
  check(`${c.id}: has binaries`, () => {
    if (!binaries.length) throw new Error('no Mach-O file in the bundle')
    return binaries.length
  })
  for (const bin of binaries)
    check(`${c.id}: lipo -archs ${relative(payload, bin)}`, () => {
      const archs = sh('lipo', ['-archs', bin]).trim()
      const missing = ['arm64', 'x86_64'].filter((a) => !archs.split(' ').includes(a))
      if (missing.length) throw new Error(`missing ${missing.join(', ')} (has ${archs})`)
      return archs
    })
  check(`${c.id}: codesign --verify --deep --strict`, () => void sh('codesign', ['--verify', '--deep', '--strict', payload]))
  check(`${c.id}: webapp/index.html`, () => `${statSync(join(payload, 'Contents/Resources/webapp/index.html')).size} bytes`)
  check(`${c.id}: source and license notices`, () => {
    const licenses = join(payload, 'Contents/Resources/Licenses')
    for (const name of [`${FILE_NAME}.txt`, 'Source.txt', 'JUCE.md', 'Signalsmith-Stretch.txt', 'Signalsmith-Linear.txt',
      'Geist.txt', 'AudioUnitSDK.txt', 'VST3-SDK.txt', 'Web/react.txt', 'Web/react-dom.txt', 'Web/scheduler.txt', 'Web/tailwindcss.txt']) {
      if (!statSync(join(licenses, name)).size) throw new Error(`empty license notice: ${name}`)
    }
  })
  const plist = join(payload, 'Contents/Info.plist')
  check(`${c.id}: names: the bundle, its CFBundleName, Source.txt and its page's title say ${NAME}`, () => {
    names(c.payload, NAME)
    names(plistValue(plist, 'CFBundleName'), NAME)
    // Source.txt's first line is the product's name; the rest holds the repository's address, an id.
    names(readFileSync(join(payload, 'Contents/Resources/Licenses/Source.txt'), 'utf8').split('\n')[0], NAME)
    return names(readFileSync(join(payload, 'Contents/Resources/webapp/index.html'), 'utf8').match(/<title>[^<]*<\/title>/)?.[0] ?? 'no <title>', NAME)
  })
  if (c.id === 'au')
    check('au: names: the AU says the product name, its description no old name', () =>
      `${names(plistValue(plist, 'AudioComponents:0:name'), NAME)} · ${names(plistValue(plist, 'AudioComponents:0:description'))}`)
  check(`${c.id}: Info.plist says build ${BUILD.label}`, () => {
    const found = `${plistValue(plist, 'CFBundleShortVersionString')} (${plistValue(plist, 'CFBundleVersion')}) · ${plistValue(plist, 'DiceFxCommit')}`
    if (found !== BUILD.label) throw new Error(`the bundle is ${found}`)
  })
  check(`${c.id}: each slice of the executable carries ${BUILD.commit}`, () => {
    const main = join(payload, 'Contents/MacOS', plistValue(plist, 'CFBundleExecutable'))
    const slices = sh('lipo', ['-archs', main]).trim().split(' ')
    for (const arch of slices) {
      const thin = join(work, `${c.id}-${arch}`)
      sh('lipo', [main, '-thin', arch, '-output', thin])
      if (!readFileSync(thin).includes(`${BUILD.commit}\0`)) throw new Error(`the ${arch} slice does not`)
    }
    return slices.join(', ')
  })
  if (c.id === 'au')
    check(`au: AudioComponents version is ${BUILD.version}'s AU code, whatever the build number`, () => {
      const code = Number(plistValue(plist, 'AudioComponents:0:version'))
      if (code !== auVersionCode(BUILD.version)) throw new Error(`AudioComponents version ${code}, ${BUILD.version} is ${auVersionCode(BUILD.version)}`)
      return `0x${code.toString(16)}`
    })
  if (c.id === 'app')
    check('app: icon', () => {
      const name = sh('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIconFile', plist]).trim()
      const icns = join(payload, 'Contents/Resources', name.endsWith('.icns') ? name : `${name}.icns`)
      return `${name} (${statSync(icns).size} bytes)`
    })
  if (SIGNED) {
    check(`${c.id}: Developer ID Application`, () => {
      sh('codesign', ['--verify', '--strict', '-R', `=${DEVELOPER_ID}`, payload])
      return report('codesign', ['-dvv', payload]).text.match(/^Authority=.*/m)[0]
    })
    for (const bin of binaries) {
      const signature = report('codesign', ['-dvv', bin]).text
      check(`${c.id}: hardened runtime ${relative(payload, bin)}`, () => {
        const flags = signature.match(/^CodeDirectory .*flags=\S+/m)?.[0] ?? signature
        if (!/flags=0x[0-9a-f]+\([^)]*\bruntime\b/.test(flags)) throw new Error(flags)
      })
      check(`${c.id}: secure timestamp ${relative(payload, bin)}`, () => {
        const timestamp = signature.match(/^Timestamp=.*/m)?.[0]
        if (!timestamp) throw new Error(signature.match(/^Signed Time=.*/m)?.[0] ?? 'no Timestamp in codesign -dvv')
        return timestamp
      })
    }
    check(`${c.id}: spctl --assess`, () => gatekeeper(c.id === 'app' ? 'execute' : 'install', payload))
  }

  for (const script of files(join(dir, 'Scripts'))) {
    const shell = readFileSync(script, 'utf8').startsWith('#!/bin/bash') ? 'bash' : 'sh'
    check(`${c.id}: ${shell} -n Scripts/${relative(join(dir, 'Scripts'), script)}`, () => void sh(shell, ['-n', script]))
  }
}

if (SIGNED) {
  check('pkgutil --check-signature: Developer ID Installer', () => {
    const { text } = report('pkgutil', ['--check-signature', pkg])
    const lines = ['Status: signed by a developer certificate issued by Apple for distribution', 'Signed with a trusted timestamp', '1. Developer ID Installer: ']
    if (!lines.every((l) => text.includes(l))) throw new Error(text.split('\n').slice(1, 6).map((l) => l.trim()).join(' | '))
    return text.match(/1\. (.*)/)[1]
  })
  check('stapler validate', () => {
    const { ok, text } = report('xcrun', ['stapler', 'validate', pkg])
    if (!ok) throw new Error(`no stapled ticket: ${text.split('\n').join(' | ')}`)
  })
  check('spctl --assess --type install', () => gatekeeper('install', pkg))
}

for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}${r.detail === '' ? '' : `  (${r.detail})`}`)
let signature
try {
  signature = sh('pkgutil', ['--check-signature', pkg])
} catch (e) {
  signature = String(e.stdout || e.message)
}
console.log(`info  pkgutil --check-signature: ${signature.match(/Status: .*/)?.[0] ?? signature.trim()}`)

const failed = results.filter((r) => !r.ok).length
if (process.argv.includes('--keep') || failed) console.log(`\nExpanded copy: ${expanded}`)
else rmSync(work, { recursive: true, force: true })
console.log(failed ? `\n${failed} of ${results.length} checks failed` : `\nAll ${results.length} checks passed`)
process.exit(failed ? 1 : 0)
