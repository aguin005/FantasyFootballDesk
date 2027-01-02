/** Small helpers for surfaces that follow a finger and then carry on by themselves. */

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
export const lerp = (from, to, share) => from + (to - from) * share
export const still = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

// A step this short keeps a stiff spring stable however long a frame took.
const STEP = 0.004
const LONGEST = 0.05

/** Moves x and its speed v on by dt seconds toward a target. */
export function springStep(state, to, dt, stiffness, damping) {
  for (let left = Math.min(dt, LONGEST); left > 0; left -= STEP) {
    const step = Math.min(left, STEP)
    state.v += (-stiffness * (state.x - to) - damping * state.v) * step
    state.x += state.v * step
  }
}

/**
 * A value on a spring that can be taken hold of at any moment: set puts it
 * somewhere, go lets it run there from the speed it has. draw gets every new value.
 */
export function spring(draw, { stiffness = 170, damping = 22, rest = 0.0005 } = {}) {
  const state = { x: 0, v: 0 }
  let to = 0
  let frame = 0
  let last = 0
  const run = (time) => {
    springStep(state, to, last ? (time - last) / 1000 : 1 / 60, stiffness, damping)
    last = time
    const over = Math.abs(state.x - to) < rest && Math.abs(state.v) < rest * 20
    if (over) Object.assign(state, { x: to, v: 0 })
    frame = over ? 0 : requestAnimationFrame(run)
    draw(state.x)
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
  }
  return {
    get at() {
      return state.x
    },
    get to() {
      return to
    },
    stop,
    set(x) {
      stop()
      to = x
      Object.assign(state, { x, v: 0 })
      draw(x)
    },
    go(x, speed = state.v) {
      to = x
      state.v = speed
      if (still()) return this.set(x)
      if (frame) return undefined
      last = 0
      frame = requestAnimationFrame(run)
      return undefined
    }
  }
}
