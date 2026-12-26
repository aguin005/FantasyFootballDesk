/**
 * Topographic contours: rings of rippling lines, the way a map draws a hill.
 *
 * Each ring is a circle whose radius is nudged by a few sine waves around its
 * edge. The waves come from your weekly scores, so a steady season draws calm,
 * round rings and a wild one draws rings that pinch and bulge. Moving the waves'
 * phase over time makes the rings ripple. Inner rings are drawn tighter and
 * outer rings looser, which is what makes a stack of rings read as terrain.
 *
 * Everything here is plain math with no browser code, so the app icon is drawn
 * from the same shapes as the screen.
 */

/** A small repeatable random number generator, mulberry32, seeded from a string. */
export function seeded(text = 'contours') {
  let state = 2166136261
  for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The waves for a set of rings. With weekly scores, each week above or below
 * the season's average adds a wave whose strength follows how far off it was.
 * Without scores the waves come from the seed alone.
 */
export function waves(values = [], seed = 'season') {
  const random = seeded(seed)
  const list = values.filter((value) => Number.isFinite(value))
  const average = list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0
  const scale = average || 1
  const count = Math.max(3, Math.min(6, list.length || 4))
  return Array.from({ length: count }, (_, index) => {
    const value = list.length ? list[Math.floor((index / count) * list.length)] : null
    const swing = value == null ? 0.5 : Math.min(1, Math.abs(value - average) / (scale * 0.25))
    return {
      k: index + 2,
      amp: 0.018 + 0.05 * swing * random(),
      phase: random() * Math.PI * 2,
      speed: (0.15 + random() * 0.35) * (random() < 0.5 ? -1 : 1)
    }
  })
}

/**
 * One ring as SVG path data: a closed curve around (cx, cy) with base radius r,
 * smoothed with Catmull-Rom splines. t is the time in seconds, depth runs from
 * 0 at the center ring to 1 at the outermost and sets how much it ripples.
 */
export function ringPath(cx, cy, r, list, t = 0, depth = 0, options) {
  return ringDrawer(list, options)(cx, cy, r, t, depth)
}

/**
 * ringPath for drawing the same waves over and over: (cx, cy, r, t, depth) to
 * path data. The angles never change, so their sines and cosines are worked out
 * once. sin(a + b) = sin(a)cos(b) + cos(a)sin(b) then leaves two to work out
 * per wave for each ring, instead of one per wave for every point.
 */
export function ringDrawer(list, { points = 72, squash = 1 } = {}) {
  const angles = Array.from({ length: points }, (_, i) => (i / points) * Math.PI * 2)
  const cos = angles.map(Math.cos)
  const sin = angles.map(Math.sin)
  const table = list.map(({ k }) => ({ sin: angles.map((angle) => Math.sin(k * angle)), cos: angles.map((angle) => Math.cos(k * angle)) }))
  const offsets = new Float64Array(points)
  const xs = new Float64Array(points)
  const ys = new Float64Array(points)

  return (cx, cy, r, t = 0, depth = 0) => {
    offsets.fill(0)
    list.forEach((wave, index) => {
      const shift = wave.phase + wave.speed * t + depth * 1.7
      const amp = wave.amp * (0.4 + depth)
      const a = amp * Math.cos(shift)
      const b = amp * Math.sin(shift)
      const { sin: s, cos: c } = table[index]
      for (let i = 0; i < points; i++) offsets[i] += s[i] * a + c[i] * b
    })
    for (let i = 0; i < points; i++) {
      const radius = r * (1 + offsets[i])
      xs[i] = cx + cos[i] * radius
      ys[i] = cy + sin[i] * radius * squash
    }
    return smooth(xs, ys)
  }
}

/** A closed Catmull-Rom curve through the points, as cubic Bezier path data. */
function smooth(xs, ys) {
  const n = xs.length
  let d = `M${tenth(xs[0])} ${tenth(ys[0])}`
  for (let i = 0; i < n; i++) {
    const [p0, p2, p3] = [(i + n - 1) % n, (i + 1) % n, (i + 2) % n]
    d += `C${tenth(xs[i] + (xs[p2] - xs[p0]) / 6)} ${tenth(ys[i] + (ys[p2] - ys[p0]) / 6)}`
    d += ` ${tenth(xs[p2] - (xs[p3] - xs[i]) / 6)} ${tenth(ys[p2] - (ys[p3] - ys[i]) / 6)}`
    d += ` ${tenth(xs[p2])} ${tenth(ys[p2])}`
  }
  return `${d}Z`
}

const TENTHS = []

/** value.toFixed(1), much quicker: the text for each tenth is kept, and toFixed settles the near ties. */
function tenth(value) {
  const scaled = Math.abs(value) * 10
  const whole = Math.round(scaled)
  if (!(whole < 10000) || Math.abs(Math.abs(scaled - whole) - 0.5) < 1e-6) return value.toFixed(1)
  const text = (TENTHS[whole] ??= (whole / 10).toFixed(1))
  return value < 0 ? `-${text}` : text
}

/**
 * The radii for a stack of rings, from a small center out past the frame's
 * corners, spaced closer near the middle the way a steep hill's lines bunch.
 */
export function radii(count, inner, outer) {
  return Array.from({ length: count }, (_, index) => {
    const share = count === 1 ? 1 : index / (count - 1)
    return inner + (outer - inner) * share ** 1.25
  })
}

/** A color partway along a list of hex colors, for coloring each ring in turn. */
export function blend(colors, share) {
  if (colors.length === 1) return colors[0]
  const position = Math.min(0.9999, Math.max(0, share)) * (colors.length - 1)
  const index = Math.floor(position)
  const local = position - index
  const [a, b] = [hex(colors[index]), hex(colors[index + 1])]
  const mix = a.map((value, channel) => Math.round(value + (b[channel] - value) * local))
  return `rgb(${mix.join(' ')})`
}

function hex(color) {
  const value = color.replace('#', '')
  return [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16))
}
