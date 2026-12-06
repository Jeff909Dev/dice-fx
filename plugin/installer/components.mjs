// The installer choices, in the order Installer shows them. build-installer.mjs packages each one
// as a component package and verify-pkg.mjs checks each one inside the finished .pkg.
// Scripts: plugin/installer/scripts/{preinstall,postinstall}-<id>, plus every *.sh helper.
import { NAME } from '../../shared/product.mjs'
import { bundles } from '../scripts/artefacts.mjs'

const built = bundles(true)

export const COMPONENTS = [
  {
    id: 'vst3',
    title: 'VST3 plug-in',
    description: 'For Ableton Live, Bitwig Studio, Cubase, FL Studio, Reaper, Studio One and other VST3 hosts.',
    source: built.vst3,
    payload: `${NAME}.vst3`,
    location: '/Library/Audio/Plug-Ins/VST3',
  },
  {
    id: 'au',
    title: 'Audio Unit',
    description: 'For Logic Pro, GarageBand and other Audio Unit hosts.',
    source: built.au,
    payload: `${NAME}.component`,
    location: '/Library/Audio/Plug-Ins/Components',
  },
  {
    id: 'app',
    title: 'Standalone app',
    description: `${NAME} without a DAW, in /Applications, playing its own demo loop.`,
    source: built.app,
    payload: `${NAME}.app`,
    location: '/Applications',
  },
]

export const pkgFile = (c) => `DiceFx-${c.id}.pkg`
export const pkgId = (c) => `com.stepista.dicefx.pkg.${c.id}`
