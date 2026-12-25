import test from 'node:test'
import assert from 'node:assert/strict'
import { blend, radii, ringDrawer, ringPath, seeded, waves } from '../web/src/lib/contours.js'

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

/** Each ring worked out the long way, point by point, to check the quick way against. */
function longhand(cx, cy, r, list, t, depth, { points = 72, squash = 1 } = {}) {
  const coords = Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * Math.PI * 2
    let offset = 0
    for (const wave of list) offset += wave.amp * (0.4 + depth) * Math.sin(wave.k * angle + wave.phase + wave.speed * t + depth * 1.7)
    const radius = r * (1 + offset)
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius * squash]
  })
  const at = (i) => coords[(i + points) % points]
  const f = (value) => value.toFixed(1)
  let d = `M${f(coords[0][0])} ${f(coords[0][1])}`
  for (let i = 0; i < points; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  }
  return `${d}Z`
}

test('contours: the quick ring maths draws exactly the longhand rings', () => {
  const random = seeded('sweep')
  for (let season = 0; season < 300; season++) {
    const weeks = Array.from({ length: Math.floor(random() * 18) }, () => 60 + random() * 100)
    const list = waves(weeks, `league-${season}`)
    const options = season % 3 ? {} : { squash: 0.4 + random(), points: 12 + Math.floor(random() * 90) }
    const ring = ringDrawer(list, options)
    for (let i = 0; i < 18; i++) {
      // Centers and sizes past the frame's edges, and from the first moment to a day in.
      const [cx, cy, r, depth] = [random() * 400, random() * 400, random() * 480, i / 17]
      const t = [0, random() * 10, random() * 86400][i % 3]
      const expected = longhand(cx, cy, r, list, t, depth, options)
      assert.equal(ring(cx, cy, r, t, depth), expected)
      if (i === 0) assert.equal(ringPath(cx, cy, r, list, t, depth, options), expected)
    }
  }
})

test('contours: coordinates round exactly as toFixed(1) does', () => {
  const list = waves([], 'round')
  // A ring with no size sits on its center, so its path is the center's text over and over.
  const ring = ringDrawer(list, { points: 3 })
  const values = [0, -0, 0.04, -0.04, 0.05, -0.05, 0.25, -0.25, 12.35, -12.35, 999.95, 1000, 1234.56, -1234.56, 1e21]
  for (let i = -5000; i < 5000; i++) values.push(i / 20, i / 20 + 1e-13, i / 7)
  for (const value of values) assert.equal(ring(value, value, 0), longhand(value, value, 0, list, 0, 0, { points: 3 }))
})
