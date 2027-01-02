/**
 * The feel of a dragged surface: how fast the finger was going when it let go, and
 * a way to come to rest that starts at that speed instead of from a standstill.
 */

// Only the last moment of a drag counts, so a slow pull that ends in a flick is a
// flick, and a finger that stopped before it lifted lets go of a still surface.
const RECENT_MS = 90
const STEPS = 32
const FREQUENCY = 15
const LINEAR = globalThis.CSS?.supports?.('transition-timing-function', 'linear(0, 1)')

/**
 * Follows a finger along one axis. Times are those of the events, which a busy phone
 * can hand over late. speed() is in pixels a millisecond.
 */
export function tracker(at, t) {
  let points = [{ at, t }]
  return {
    move(next, t) {
      points = [...points.filter((point) => t - point.t < RECENT_MS), { at: next, t }]
    },
    speed(t) {
      const recent = points.filter((point) => t - point.t < RECENT_MS)
      const [first, last] = [recent[0], recent.at(-1)]
      return recent.length > 1 && last.t > first.t ? (last.at - first.at) / (last.t - first.t) : 0
    }
  }
}

/**
 * A transition over distance pixels that sets off at speed, in pixels a
 * millisecond toward the end. damping 1 stops dead, less goes a little past.
 */
export function release(distance, speed, { damping = 1, seconds = 0.5 } = {}) {
  const travel = Math.max(1, Math.abs(distance))
  // As a share of the way per second. A flick over a few pixels would shoot off.
  const start = Math.min(30, Math.max(-6, (speed * 1000) / travel))
  if (!LINEAR) {
    const slope = Math.min(1, Math.max(0, start * seconds * 0.2))
    return `transform ${seconds}s cubic-bezier(0.2, ${slope.toFixed(3)}, 0.1, 1)`
  }
  const left = (t) => {
    const fade = Math.exp(-damping * FREQUENCY * t)
    if (damping >= 1) return fade * (1 + (FREQUENCY - start) * t)
    const beat = FREQUENCY * Math.sqrt(1 - damping * damping)
    return fade * (Math.cos(beat * t) + ((damping * FREQUENCY - start) / beat) * Math.sin(beat * t))
  }
  const stops = Array.from({ length: STEPS }, (_, step) => (1 - left((step / STEPS) * seconds)).toFixed(4))
  return `transform ${seconds}s linear(${stops.join(', ')}, 1)`
}

// A sideways drag that has begun owns the finger, so a pull on the page that the same
// finger also drew out a little is let go of (see usePullToRefresh).
export const FINGER_TAKEN = 'fingertaken'
export const takeFinger = () => window.dispatchEvent(new Event(FINGER_TAKEN))
