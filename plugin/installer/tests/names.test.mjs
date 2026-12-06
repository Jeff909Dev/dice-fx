// The installer says the product's name and never an old one (shared/product.json): its texts, its
// choices and the bundles it installs. verify-pkg.mjs checks the same in every finished .pkg.
// Run by `npm run installer:test` (node --test).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { NAME, fillNames, oldNamesIn } from '../../../shared/product.mjs'
import { COMPONENTS } from '../components.mjs'

const resources = new URL('../resources/', import.meta.url).pathname

test('every installer text says the product name once its names are filled in, and no old name', () => {
  const texts = readdirSync(resources).filter((f) => f.endsWith('.txt'))
  assert.deepEqual(texts.sort(), ['conclusion.txt', 'readme.txt', 'welcome.txt'])
  for (const f of texts) {
    const text = fillNames(readFileSync(join(resources, f), 'utf8'))
    assert.deepEqual(oldNamesIn(text), [], f)
    assert.ok(text.includes(NAME), `${f} does not say ${NAME}`)
    assert.ok(!/\{\w+\}/.test(text), `${f} has a name left to fill: ${text.match(/\{\w+\}/)}`)
  }
})

test('every choice installs a bundle under the product name, and says no old name', () => {
  for (const c of COMPONENTS) {
    assert.ok(c.payload.startsWith(`${NAME}.`), `${c.id}: ${c.payload}`)
    assert.deepEqual(oldNamesIn(`${c.title} ${c.description} ${c.payload}`), [], c.id)
  }
})
