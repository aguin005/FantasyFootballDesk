import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

// The worker is served as it is written, so the two cannot share an import.
test('the page and the service worker save to the same cache', () => {
  const name = (file) => fs.readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8').match(/^const CACHE = '(.+)'$/m)?.[1]
  assert.ok(name('public/sw.js'))
  assert.equal(name('src/lib/useDashboard.js'), name('public/sw.js'))
})
