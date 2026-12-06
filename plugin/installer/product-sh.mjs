// product.sh, which every component package's scripts source: the product's name, its bundle id and
// each name it had before. build-installer.mjs writes it from shared/product.json and the built
// bundles; installer:test writes one for a made-up product and runs the scripts with it.

/** A single-quoted shell word: any text, as it is. */
const quote = (s) => `'${String(s).replaceAll("'", "'\\''")}'`

export function productSh({ name, previous, bundleId }) {
  return [
    "# Written by plugin/installer/build-installer.mjs from shared/product.json and the bundles' Info.plist.",
    `product_name=${quote(name)}`,
    `bundle_id=${quote(bundleId)}`,
    '# Runs "$@" <name> once for each name the product had before.',
    'each_previous_name() {',
    ...(previous.length ? previous.map((n) => `  "$@" ${quote(n)}`) : ['  :']),
    '}',
    '',
  ].join('\n')
}
