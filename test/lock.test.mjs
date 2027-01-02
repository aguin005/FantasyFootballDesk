import test from 'node:test'
import assert from 'node:assert/strict'
import { ITERATIONS, deriveKey, isPin, isSealed, open, openWithPin, seal, siteSalt } from '../web/src/lib/lock.js'
import { failed, formatWait, nextLock, remaining, waitAfter, waitLabel } from '../web/src/lib/pinGuard.js'
import { runRefresh } from './helpers/pipeline.mjs'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

test('a PIN is exactly six digits', () => {
  assert.equal(isPin('482913'), true)
  assert.equal(isPin('000000'), true)
  for (const bad of ['48291', '4829130', '48 913', 'abcdef', '', null, undefined, '48291a']) assert.equal(isPin(bad), false, String(bad))
})

test('each site gets its own salt, the same on every run', async () => {
  const salt = await siteSalt('owner/repo')
  assert.equal(salt, await siteSalt('owner/repo'))
  assert.notEqual(salt, await siteSalt('owner/other'))
  assert.equal(Buffer.from(salt, 'base64').length, 16)
})

test('sealed with a PIN, opened only with that PIN', async () => {
  const salt = await siteSalt('owner/repo')
  const value = { generatedAt: '2026-12-09T00:00:00Z', leagues: [{ name: 'Fourth, Long, and Hopeful', roster: [{ name: 'Josh Allen' }] }] }
  const sealed = await seal(value, '482913', { salt, iterations: 1000 })
  assert.equal(isSealed(sealed), true)
  assert.equal(isSealed(value), false)
  assert.deepEqual(Object.keys(sealed).sort(), ['data', 'iterations', 'iv', 'kdf', 'salt', 'sealed'])
  assert.equal(JSON.stringify(sealed).includes('Josh'), false, 'nothing readable inside')
  const { value: opened, key } = await openWithPin(sealed, '482913')
  assert.deepEqual(opened, value)
  assert.deepEqual(await open(sealed, key), value, 'the kept key opens it without the PIN')
  await assert.rejects(openWithPin(sealed, '482914'), 'one digit off')
  const again = await seal(value, '482913', { salt, iterations: 1000 })
  assert.notEqual(again.iv, sealed.iv, 'every run encrypts afresh')
  assert.deepEqual(await open(again, key), value, 'and the same key still opens it')
  assert.equal(ITERATIONS, 600000)
  assert.equal((await deriveKey('482913', salt, 1000)).length, 32)
})

test('wrong PINs lock the screen for longer each time', () => {
  assert.deepEqual([1, 2, 3, 4].map(waitAfter), [0, 0, 0, 0])
  assert.equal(waitAfter(5), 5 * MINUTE)
  assert.deepEqual([6, 7, 8, 9].map(waitAfter), [0, 0, 0, 0])
  assert.equal(waitAfter(10), HOUR)
  assert.deepEqual([11, 12, 13, 14].map(waitAfter), [0, 0, 0, 0])
  assert.deepEqual([15, 16, 20, 40].map(waitAfter), [24 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR], 'a day after every one from the fifteenth')

  let state = { fails: 0, until: null }
  for (let attempt = 1; attempt <= 4; attempt++) state = failed(state, 1000)
  assert.deepEqual(state, { fails: 4, until: null })
  assert.deepEqual(nextLock(state), { left: 1, wait: 5 * MINUTE })
  state = failed(state, 1000)
  assert.deepEqual(state, { fails: 5, until: 1000 + 5 * MINUTE })
  assert.equal(remaining(state, 1000 + MINUTE), 4 * MINUTE)
  assert.equal(remaining(state, 1000 + 5 * MINUTE), 0)
  assert.deepEqual(nextLock(state), { left: 5, wait: HOUR })
  assert.deepEqual(nextLock({ fails: 14 }), { left: 1, wait: 24 * HOUR })
  assert.deepEqual(nextLock({ fails: 30 }), { left: 1, wait: 24 * HOUR })
  assert.deepEqual(nextLock(null), { left: 5, wait: 5 * MINUTE })
})

test('the lock reads as a countdown', () => {
  assert.equal(formatWait(5 * MINUTE), '5:00')
  assert.equal(formatWait(4 * MINUTE + 1500), '4:02')
  assert.equal(formatWait(59 * 1000 + 1), '1:00')
  assert.equal(formatWait(HOUR), '1 h 0 m')
  assert.equal(formatWait(24 * HOUR - MINUTE + 1), '24 h 0 m')
  assert.deepEqual([waitLabel(5 * MINUTE), waitLabel(HOUR), waitLabel(24 * HOUR)], ['5 minute', '1 hour', '24 hour'])
})

test('with SITE_PIN set, the refresh publishes the dashboard locked', async () => {
  const env = { SITE_PIN: '482913', GITHUB_REPOSITORY: 'tests/league-desk' }
  const first = runRefresh({ env })
  assert.equal(first.status, 0, first.log)
  assert.match(first.log, /Locked the published dashboard with your PIN/)
  assert.equal(isSealed(first.data), true)
  assert.equal(first.data.salt, await siteSalt('tests/league-desk'))
  assert.deepEqual(first.stamp, { generatedAt: '2026-11-03T16:00:00.000Z' }, 'the stamp stays readable, it holds only the time')
  const { value } = await openWithPin(first.data, '482913')
  assert.equal(value.week, 9)
  assert.equal(value.leagues.length, 2)

  // The next run opens the last one to see what changed.
  const second = runRefresh({ dir: first.dir, now: '2026-11-03T16:15:00Z', env })
  assert.equal(second.status, 0, second.log)
  assert.deepEqual((await openWithPin(second.data, '482913')).value.changes, [], 'compared against the opened previous run')

  // After the PIN changes, the old file cannot be opened and What changed starts over.
  const changed = runRefresh({ dir: first.dir, now: '2026-11-03T16:30:00Z', env: { ...env, SITE_PIN: '135790' } })
  assert.equal(changed.status, 0, changed.log)
  assert.match(changed.log, /locked with a different PIN, so What changed starts over/)
  await assert.rejects(openWithPin(changed.data, '482913'))

  // Without SITE_PIN, the file is published readable, as before.
  const open = runRefresh()
  assert.match(open.log, /SITE_PIN is not set/)
  assert.equal(isSealed(open.data), false)
})

test('a SITE_PIN that is not six digits stops the run', () => {
  const run = runRefresh({ env: { SITE_PIN: '12345' } })
  assert.notEqual(run.status, 0)
  assert.match(run.log, /SITE_PIN must be exactly 6 digits/)
})
