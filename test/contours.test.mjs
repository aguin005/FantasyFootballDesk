import test from 'node:test'
import assert from 'node:assert/strict'
import { blend, radii, ringPath, waves } from '../web/src/lib/contours.js'

test('contours: closed, repeatable rings that widen outward', () => {
  const list = waves([100, 120, 90, 130], 'seed')
  assert.deepEqual(list, waves([100, 120, 90, 130], 'seed'), 'the same seed draws the same rings')
  assert.notDeepEqual(list, waves([100, 120, 90, 130], 'other'))
  const path = ringPath(200, 200, 80, list, 1.5, 0.5)
  assert.match(path, /^M[\d.]+ [\d.]+(C[\d. ]+)+Z$/)
  assert.equal(path, ringPath(200, 200, 80, list, 1.5, 0.5))
  assert.notEqual(path, ringPath(200, 200, 80, list, 2, 0.5), 'time moves the ripple')
  assert.equal(waves([], 'empty').length, 4, 'no scores yet still draws rings')
  const sizes = radii(6, 10, 300)
  assert.deepEqual([sizes[0], sizes.at(-1)], [10, 300])
  assert.ok(sizes.every((size, index) => index === 0 || size > sizes[index - 1]))
  assert.equal(blend(['#000000', '#ffffff'], 0), 'rgb(0 0 0)')
  assert.equal(blend(['#000000', '#ffffff'], 1), 'rgb(255 255 255)')
  assert.equal(blend(['#000000', '#ffffff'], 0.5), 'rgb(128 128 128)')
})
