// Where CMake leaves each bundle. build-plugin.mjs writes them and the installer packages them.
import { join } from 'node:path'
import { NAME } from '../../shared/product.mjs'

export const PLUGIN = new URL('..', import.meta.url).pathname

// The universal build has its own tree, so it never changes the architectures cached in the
// native dev build (CMAKE_OSX_ARCHITECTURES is a FORCE'd cache entry).
export const buildDir = (universal) => join(PLUGIN, universal ? 'build-universal' : 'build')

export const bundles = (universal, config = 'Release') => {
  const artefacts = join(buildDir(universal), 'DiceFx_artefacts', config)
  return {
    vst3: join(artefacts, `VST3/${NAME}.vst3`),
    au: join(artefacts, `AU/${NAME}.component`),
    app: join(artefacts, `Standalone/${NAME}.app`),
  }
}
