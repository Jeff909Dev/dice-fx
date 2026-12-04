// npm run installer:test runs this: the UI's packages are installed only into a folder of the
// checkout's own. A worktree's ui/node_modules is often a link to the main checkout's, and npm ci
// through that link empties the main checkout's folder (it did on 2026-12-03, under `npm run installer`).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { uiInstall } from './ui-deps.mjs'

const tree = () => {
  const root = mkdtempSync(join(tmpdir(), 'dicefx-ui-deps-'))
  const ui = join(root, 'ui')
  mkdirSync(ui)
  writeFileSync(join(ui, 'package.json'), '{}')
  return { root, ui }
}

test('a ui/node_modules of its own, or none, gets npm ci', () => {
  const { root, ui } = tree()
  try {
    assert.deepEqual(uiInstall(ui), ['npm', ['--prefix', ui, 'ci']])
    mkdirSync(join(ui, 'node_modules'))
    assert.deepEqual(uiInstall(ui), ['npm', ['--prefix', ui, 'ci']])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a ui/node_modules that links to another checkout's is used as it is: no npm ci, which would empty it", () => {
  const { root, ui } = tree()
  const shared = join(root, 'main-node_modules')
  mkdirSync(join(shared, 'react'), { recursive: true })
  symlinkSync(shared, join(ui, 'node_modules'))
  try {
    assert.equal(uiInstall(ui), null)
    assert.deepEqual(readdirSync(shared), ['react'])
  } finally {
    rmSync(join(ui, 'node_modules'))
    rmSync(root, { recursive: true, force: true })
  }
})
