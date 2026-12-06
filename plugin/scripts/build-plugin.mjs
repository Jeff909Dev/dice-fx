#!/usr/bin/env node
// The build pipeline. Never run cmake by hand: this script is the one way in.
//
//   npm run plugin:build   configure + compile VST3, AU and Standalone, copy the webapp
//                          (ui/dist if it is already built, else the placeholder) and sign ad-hoc
//   npm run plugin:full    the same, after `npm --prefix ui ci && npm --prefix ui run build`,
//                          then install VST3 + AU to ~/Library/Audio/Plug-Ins and the
//                          Standalone to ~/Applications, each under shared/product.json's name
//
// Flags: --universal (arm64 + x86_64, built in plugin/build-universal), --ui (build ui/ first
// without installing, as `npm run installer` does), --debug.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, cpus } from 'node:os'
import { FILE_NAME, NAME, PRODUCT, fillNames } from '../../shared/product.mjs'
import { PLUGIN, buildDir, bundles } from './artefacts.mjs'
import { buildId } from './build-id.mjs'
import { uiInstall } from './ui-deps.mjs'

const args = process.argv.slice(2)
const FULL = args.includes('--full')
const UNIVERSAL = args.includes('--universal')
const CONFIG = args.includes('--debug') ? 'Debug' : 'Release'
const ROOT = join(PLUGIN, '..')
const BUILD = buildDir(UNIVERSAL)
const UI = join(ROOT, 'ui')
const BUNDLES = bundles(UNIVERSAL, CONFIG)

const run = (cmd, argv, opts = {}) => {
  console.log(`  > ${cmd} ${argv.join(' ')}`)
  execFileSync(cmd, argv, { stdio: 'inherit', ...opts })
}
const step = (title) => console.log(`\n=== ${title} ===\n`)

step('JUCE')
if (!existsSync(join(PLUGIN, 'JUCE/CMakeLists.txt'))) run('node', [join(PLUGIN, 'scripts/setup-juce.mjs')])
else console.log('  plugin/JUCE present')

let webapp = join(PLUGIN, 'placeholder')
if ((FULL || args.includes('--ui')) && existsSync(join(UI, 'package.json'))) {
  step('Web UI')
  const install = uiInstall(UI)
  if (install) run(...install)
  else console.log('  ui/node_modules links to another checkout: its packages as they are, no npm ci (it would empty that folder)')
  run('npm', ['--prefix', UI, 'run', 'build'])
}
if (existsSync(join(UI, 'dist/index.html'))) webapp = join(UI, 'dist')
console.log(`  webapp: ${webapp === join(PLUGIN, 'placeholder') ? 'placeholder (ui/dist not built)' : 'ui/dist'}`)

step(`Compile (${CONFIG})`)
const id = buildId()
console.log(`  build ${id.label}`)
mkdirSync(BUILD, { recursive: true })
run('cmake', ['-S', PLUGIN, '-B', BUILD, `-DCMAKE_BUILD_TYPE=${CONFIG}`, `-DDICEFX_UNIVERSAL=${UNIVERSAL ? 'ON' : 'OFF'}`,
  `-DDICEFX_BUILD_NUMBER=${id.number}`, `-DDICEFX_COMMIT=${id.commit}`])
run('cmake', ['--build', BUILD, '--config', CONFIG, '--target', 'DiceFx_All', '-j', String(cpus().length)])

step('Webapp into the bundles, then sign')
for (const [name, bundle] of Object.entries(BUNDLES)) {
  if (!existsSync(bundle)) {
    console.error(`  missing ${name}: ${bundle}`)
    process.exit(1)
  }
  const dest = join(bundle, 'Contents/Resources/webapp')
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  cpSync(webapp, dest, { recursive: true })
  // ui/dist gets its title from vite.config.ts; the placeholder page is filled in here.
  const page = join(dest, 'index.html')
  writeFileSync(page, readFileSync(page, 'utf8').replaceAll('%PRODUCT_NAME%', NAME))
  // Ship the redistributable notices with every format, including standalone bundle copies.
  const notices = join(bundle, 'Contents/Resources/Licenses')
  mkdirSync(notices, { recursive: true })
  const licenses = {
    [`${FILE_NAME}.txt`]: join(ROOT, 'LICENSE'),
    'Source.txt': join(PLUGIN, 'resources/Source.txt'),
    'JUCE.md': join(PLUGIN, 'JUCE/LICENSE.md'),
    'Signalsmith-Stretch.txt': join(PLUGIN, 'third_party/signalsmith-stretch/LICENSE.txt'),
    'Signalsmith-Linear.txt': join(PLUGIN, 'third_party/signalsmith-linear/LICENSE.txt'),
    'Geist.txt': join(UI, 'src/assets/fonts/OFL-Geist.txt'),
    'VST3-SDK.txt': join(PLUGIN, 'JUCE/modules/juce_audio_processors_headless/format_types/VST3_SDK/LICENSE.txt'),
    'AudioUnitSDK.txt': join(PLUGIN, 'JUCE/modules/juce_audio_plugin_client/AU/AudioUnitSDK/LICENSE.txt'),
    'HarfBuzz.txt': join(PLUGIN, 'JUCE/modules/juce_graphics/fonts/harfbuzz/COPYING'),
    'SheenBidi.txt': join(PLUGIN, 'JUCE/modules/juce_graphics/unicode/sheenbidi/LICENSE'),
    'zlib.txt': join(PLUGIN, 'JUCE/modules/juce_core/zip/zlib/LICENSE'),
    'pnglib.txt': join(PLUGIN, 'JUCE/modules/juce_graphics/image_formats/pnglib/LICENSE'),
    'JPEG.txt': join(PLUGIN, 'JUCE/modules/juce_graphics/image_formats/jpglib/README'),
    'FLAC.txt': join(PLUGIN, 'JUCE/modules/juce_audio_formats/codecs/flac/Flac Licence.txt'),
    'Ogg-Vorbis.txt': join(PLUGIN, 'JUCE/modules/juce_audio_formats/codecs/oggvorbis/Ogg Vorbis Licence.txt'),
  }
  for (const [name, source] of Object.entries(licenses)) cpSync(source, join(notices, name))
  // Source.txt names the product: {name} is shared/product.json's.
  writeFileSync(join(notices, 'Source.txt'), fillNames(readFileSync(join(notices, 'Source.txt'), 'utf8')))
  cpSync(join(UI, 'licenses'), join(notices, 'Web'), { recursive: true })
  // Resources first, signature last: codesign seals the webapp too.
  execFileSync('xattr', ['-cr', bundle])
  run('codesign', ['--force', '--deep', '--sign', '-', bundle])
}

if (!FULL) {
  console.log('\nBuilt and signed (not installed). `npm run plugin:full` installs.\n')
  process.exit(0)
}

step('Install')
const FOLDERS = { vst3: 'Library/Audio/Plug-Ins/VST3', au: 'Library/Audio/Plug-Ins/Components', app: 'Applications' }
const extension = (kind) => ({ vst3: 'vst3', au: 'component', app: 'app' })[kind]
// A development copy under a name the product had before would make a DAW list it twice.
for (const [kind, folder] of Object.entries(FOLDERS))
  for (const old of PRODUCT.previous) {
    const stale = join(homedir(), folder, `${old}.${extension(kind)}`)
    if (existsSync(stale)) {
      rmSync(stale, { recursive: true, force: true })
      console.log(`  removed ${stale}: ${NAME} was called ${old}`)
    }
  }
const targets = Object.entries(FOLDERS).map(([kind, folder]) => [BUNDLES[kind], join(homedir(), folder, `${NAME}.${extension(kind)}`)])
for (const [src, dest] of targets) {
  mkdirSync(join(dest, '..'), { recursive: true })
  rmSync(dest, { recursive: true, force: true })
  // ditto keeps the bundle's symlinks and signature intact.
  run('ditto', [src, dest])
  console.log(`  -> ${dest}`)
}

for (const name of [NAME, ...PRODUCT.previous])
  for (const bundle of [`/Library/Audio/Plug-Ins/VST3/${name}.vst3`, `/Library/Audio/Plug-Ins/Components/${name}.component`])
    if (existsSync(bundle)) console.warn(`  ! a system-wide copy exists at ${bundle}; the DAW may load it instead`)

// macOS resolves AudioUnits through the registrar, not the path: refresh it.
try { execFileSync('killall', ['-9', 'AudioComponentRegistrar'], { stdio: 'ignore' }) } catch {}
try {
  const listed = execFileSync('auval', ['-a'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((l) => l.includes('Dcfx'))
  console.log(listed.length ? `  AU registered: ${listed.join(' ').trim()}` : '  AU not listed yet (rerun auval in a moment)')
} catch {
  console.log('  auval -a failed')
}
console.log('\nInstalled. Validate with: auval -v aufx Dcfx Stpa\n')
