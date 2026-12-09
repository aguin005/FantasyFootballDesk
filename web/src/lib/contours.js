/**
 * Topographic contours: rings of rippling lines, the way a map draws a hill.
 *
 * Each ring is a circle whose radius is nudged by a few sine waves around its
 * edge. The waves come from your weekly scores, so a steady season draws calm,
 * round rings and a wild one draws rings that pinch and bulge. Moving the waves'
 * phase over time makes the rings ripple. Inner rings are drawn tighter and
 * outer rings looser, which is what makes a stack of rings read as terrain.
 *
 * Everything here is plain math with no browser code, so the share image and the
 * screen draw the same shapes.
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
export function ringPath(cx, cy, r, list, t = 0, depth = 0, { points = 72, squash = 1 } = {}) {
  const coords = []
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2
    let offset = 0
    for (const wave of list) offset += wave.amp * (0.4 + depth) * Math.sin(wave.k * angle + wave.phase + wave.speed * t + depth * 1.7)
    const radius = r * (1 + offset)
    coords.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius * squash])
  }
  return smooth(coords)
}

/** A closed Catmull-Rom curve through the points, as cubic Bezier path data. */
function smooth(coords) {
  const n = coords.length
  const at = (i) => coords[(i + n) % n]
  const f = (value) => value.toFixed(1)
  let d = `M${f(coords[0][0])} ${f(coords[0][1])}`
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  }
  return `${d}Z`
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

/**
 * An orthographic globe: the lines of latitude and longitude seen from above a
 * point, as path data clipped to the near side. The view looks down from a
 * little north of the point, so the pin sits just below the middle.
 */
export function globeLines(lat, lon, { size = 300, step = 15, tilt = 18 } = {}) {
  const radius = size / 2 - 2
  const center = size / 2
  const toRad = Math.PI / 180
  const viewLat = Math.max(-70, Math.min(70, lat + tilt)) * toRad
  const viewLon = lon * toRad
  const project = (pointLat, pointLon) => {
    const phi = pointLat * toRad
    const lambda = pointLon * toRad - viewLon
    const cosc = Math.sin(viewLat) * Math.sin(phi) + Math.cos(viewLat) * Math.cos(phi) * Math.cos(lambda)
    return {
      x: center + radius * Math.cos(phi) * Math.sin(lambda),
      y: center - radius * (Math.cos(viewLat) * Math.sin(phi) - Math.sin(viewLat) * Math.cos(phi) * Math.cos(lambda)),
      visible: cosc > 0
    }
  }
  const trace = (pointsOf) => {
    let d = ''
    let drawing = false
    for (const point of pointsOf) {
      if (!point.visible) {
        drawing = false
        continue
      }
      d += `${drawing ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`
      drawing = true
    }
    return d
  }
  const lines = []
  for (let parallel = -75; parallel <= 75; parallel += step) {
    lines.push(trace(Array.from({ length: 181 }, (_, i) => project(parallel, -180 + i * 2))))
  }
  for (let meridian = -180; meridian < 180; meridian += step) {
    lines.push(trace(Array.from({ length: 91 }, (_, i) => project(-90 + i * 2, meridian))))
  }
  const pin = project(lat, lon)
  return { lines: lines.filter(Boolean), pin, radius, center }
}
