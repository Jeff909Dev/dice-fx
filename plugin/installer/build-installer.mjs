#!/usr/bin/env node
// npm run installer: the macOS package with the three formats, dist/<name>-<version>-macOS.pkg,
// the name being shared/product.json's.
//
// Runs the installer-script tests, builds the UI and a universal plugin (arm64 + x86_64, macOS 11+),
// packages the VST3, the AU and the Standalone as installer choices (components.mjs), then expands
// the .pkg and checks it (verify-pkg.mjs). docs/architecture.md § Installer says what goes where.
//
// Without DICEFX_SIGN_APP, DICEFX_SIGN_INSTALLER and DICEFX_NOTARY_PROFILE the bundles stay
// signed ad-hoc and the .pkg is unsigned. With the three it signs every bundle inside out with
// Developer ID, the hardened runtime and a secure timestamp, signs the .pkg, notarizes and staples
// it, then checks the result with verify-pkg.mjs --signed.
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FILE_NAME, NAME, PRODUCT, fillNames } from '../../shared/product.mjs'
import { buildDir } from '../scripts/artefacts.mjs'
import { buildId } from '../scripts/build-id.mjs'
import { COMPONENTS, pkgFile, pkgId } from './components.mjs'
import { files, isMachO } from './macho.mjs'
import { productSh } from './product-sh.mjs'

const fail = (message) => {
  console.error(`\ninstaller: ${message}\n`)
  process.exit(1)
}
const run = (cmd, argv) => {
  console.log(`  > ${cmd} ${argv.join(' ')}`)
  execFileSync(cmd, argv, { stdio: 'inherit' })
}
const step = (title) => console.log(`\n=== ${title} ===\n`)

// Inside out: every other Mach-O in the bundle, deepest first, then the bundle, which signs its main
// executable. No entitlements: the Standalone has no audio input bus, so it never opens the
// microphone, and WKWebView runs its JavaScript in WebKit's own processes.
const signBundle = (bundle, identity) => {
  const plist = join(bundle, 'Contents/Info.plist')
  const main = join(bundle, 'Contents/MacOS', execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim())
  const nested = files(bundle).filter((f) => f !== main && isMachO(f)).sort((a, b) => b.split('/').length - a.split('/').length)
  for (const code of [...nested, bundle]) run('codesign', ['--force', '--options', 'runtime', '--timestamp', '--sign', identity, code])
}

// The Developer ID identities, by name or SHA-1 as codesign and productbuild take them, and the
// notarytool keychain profile.
const SIGNING = ['DICEFX_SIGN_APP', 'DICEFX_SIGN_INSTALLER', 'DICEFX_NOTARY_PROFILE']
const unset = SIGNING.filter((v) => !process.env[v])
if (unset.length && unset.length < SIGNING.length) fail(`${unset.join(' and ')} not set: set all of ${SIGNING.join(', ')} or none`)
const [app, installer, notary] = SIGNING.map((v) => process.env[v])
const signing = unset.length ? null : { app, installer, notary }

const INSTALLER = new URL('.', import.meta.url).pathname
const ROOT = join(INSTALLER, '../..')
const STAGE = join(buildDir(true), 'installer')

const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const cmakeVersion = readFileSync(join(ROOT, 'plugin/CMakeLists.txt'), 'utf8').match(/project\(\s*DiceFx\s+VERSION\s+([\d.]+)/)?.[1]
if (cmakeVersion !== version) fail(`package.json is ${version} but plugin/CMakeLists.txt has VERSION ${cmakeVersion}`)
const PKG = join(ROOT, 'dist', `${FILE_NAME}-${version}-macOS.pkg`)
// The build number goes in each component package's version too, so the receipts say which build
// is installed (pkgutil --pkg-info com.stepista.dicefx.pkg.app) and a later .pkg is a newer one.
const id = buildId()
const pkgVersion = `${version}.${id.number}`
console.log(`${NAME} ${id.label} -> ${PKG}`)
console.log(
  signing
    ? `Signed build: bundles with "${app}", the .pkg with "${installer}", notarized with the profile ${notary}`
    : `Unsigned build: ${SIGNING.join(', ')} are not set`,
)

step('Tests')
run('npm', ['run', '--silent', 'installer:test'])

step('UI and universal plugin')
run('node', [join(ROOT, 'plugin/scripts/build-plugin.mjs'), '--universal', '--ui'])
// The placeholder page is an index.html too, so compare against the real UI build.
const ui = readFileSync(join(ROOT, 'ui/dist/index.html'))
for (const c of COMPONENTS)
  if (!readFileSync(join(c.source, 'Contents/Resources/webapp/index.html')).equals(ui)) fail(`${c.payload} does not carry ui/dist`)

step('Component packages')
rmSync(STAGE, { recursive: true, force: true })
mkdirSync(join(STAGE, 'pkgs'), { recursive: true })
const helpers = readdirSync(join(INSTALLER, 'scripts')).filter((f) => f.endsWith('.sh'))
// The scripts know the product by its name and by its bundles' id, the same in all three, which
// stays whatever the name: remove-previous.sh finds a bundle left under an older name by it.
const bundleIds = [...new Set(COMPONENTS.map((c) => execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(c.source, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()))]
if (bundleIds.length !== 1) fail(`the bundles do not share one CFBundleIdentifier: ${bundleIds.join(', ')}`)
const product = productSh({ name: NAME, previous: PRODUCT.previous, bundleId: bundleIds[0] })
for (const c of COMPONENTS) {
  const root = join(STAGE, 'root', c.id)
  const scripts = join(STAGE, 'scripts', c.id)
  mkdirSync(root, { recursive: true })
  mkdirSync(scripts, { recursive: true })
  // ditto keeps a bundle's symlinks and signature intact.
  run('ditto', [c.source, join(root, c.payload)])
  if (signing) signBundle(join(root, c.payload), signing.app)

  const hooks = ['preinstall', 'postinstall'].filter((h) => existsSync(join(INSTALLER, 'scripts', `${h}-${c.id}`)))
  for (const h of hooks) copyFileSync(join(INSTALLER, 'scripts', `${h}-${c.id}`), join(scripts, h))
  for (const f of helpers) copyFileSync(join(INSTALLER, 'scripts', f), join(scripts, f))
  writeFileSync(join(scripts, 'product.sh'), product)
  for (const f of readdirSync(scripts)) chmodSync(join(scripts, f), 0o755)

  const args = ['--root', root, '--install-location', c.location, '--scripts', scripts, '--identifier', pkgId(c), '--version', pkgVersion]
  // Installer moves a relocatable bundle to wherever it finds one with the same id, and older
  // pkgbuild versions mark bundles relocatable by default. The VST3, the AU and the app all share
  // com.stepista.dicefx, so a VST3 could land on the development AU in ~/Library. Pin it off.
  // The preinstall has already removed what was there, so the version check goes too: running
  // an older .pkg installs that version.
  const plist = join(STAGE, `${c.id}.plist`)
  run('pkgbuild', ['--analyze', '--root', root, plist])
  const entries = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }))
  entries.forEach((_, i) => {
    run('plutil', ['-replace', `${i}.BundleIsRelocatable`, '-bool', 'NO', plist])
    run('plutil', ['-replace', `${i}.BundleIsVersionChecked`, '-bool', 'NO', plist])
  })
  args.push('--component-plist', plist)
  run('pkgbuild', [...args, join(STAGE, 'pkgs', pkgFile(c))])
}

step('Product archive')
// The texts say {name}; the archive gets them with the name filled in.
const resources = join(STAGE, 'resources')
mkdirSync(resources, { recursive: true })
for (const f of readdirSync(join(INSTALLER, 'resources'))) writeFileSync(join(resources, f), fillNames(readFileSync(join(INSTALLER, 'resources', f), 'utf8')))
const distribution = `<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>${NAME} ${version} (${id.number})</title>
    <welcome file="welcome.txt" mime-type="text/plain"/>
    <readme file="readme.txt" mime-type="text/plain"/>
    <conclusion file="conclusion.txt" mime-type="text/plain"/>
    <options customize="always" require-scripts="false" hostArchitectures="arm64,x86_64"/>
    <domains enable_anywhere="false" enable_currentUserHome="false" enable_localSystem="true"/>
    <allowed-os-versions><os-version min="11.0"/></allowed-os-versions>
    <choices-outline>
${COMPONENTS.map((c) => `        <line choice="${c.id}"/>`).join('\n')}
    </choices-outline>
${COMPONENTS.map(
  (c) => `    <choice id="${c.id}" title="${c.title}" description="${c.description}" start_selected="true">
        <pkg-ref id="${pkgId(c)}"/>
    </choice>`,
).join('\n')}
${COMPONENTS.map((c) => `    <pkg-ref id="${pkgId(c)}" version="${pkgVersion}" onConclusion="none">${pkgFile(c)}</pkg-ref>`).join('\n')}
</installer-gui-script>
`
writeFileSync(join(STAGE, 'distribution.xml'), distribution)
mkdirSync(join(ROOT, 'dist'), { recursive: true })
rmSync(PKG, { force: true })
run('productbuild', [
  '--distribution', join(STAGE, 'distribution.xml'),
  '--resources', resources,
  '--package-path', join(STAGE, 'pkgs'),
  ...(signing ? ['--sign', signing.installer, '--timestamp'] : []),
  PKG,
])

const verify = (...args) => {
  try {
    run('node', [join(INSTALLER, 'verify-pkg.mjs'), PKG, ...args])
  } catch {
    rmSync(PKG, { force: true })
    fail('the .pkg failed its checks and was deleted')
  }
}
step('Check the .pkg')
verify()

if (signing) {
  step('Notarize')
  const submit = ['notarytool', 'submit', PKG, '--keychain-profile', signing.notary, '--wait', '--output-format', 'json']
  console.log(`  > xcrun ${submit.join(' ')}`)
  let result
  try {
    result = JSON.parse(execFileSync('xcrun', submit, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }))
  } catch (e) {
    try {
      result = JSON.parse(e.stdout)
    } catch {
      result = { status: `failed, notarytool exited ${e.status}` }
    }
  }
  if (result.status !== 'Accepted') {
    const log = result.id ? `\nDetails: xcrun notarytool log ${result.id} --keychain-profile ${signing.notary}` : ''
    fail(`notarization ${result.status}. ${PKG} is signed but not notarized.${log}`)
  }
  run('xcrun', ['stapler', 'staple', PKG])
  step('Check the signatures')
  verify('--signed')
}

console.log(`\n${PKG}  ${(statSync(PKG).size / 1024 / 1024).toFixed(1)} MB, ${signing ? 'signed, notarized and stapled' : 'unsigned'}\n`)
