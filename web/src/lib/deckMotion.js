import { clamp, springStep, still } from './spring.js'

// Each card further back is this much smaller.
const SHRINK = 0.045
// A flick is this fast, in pixels a millisecond, or the card went this share of the way.
const FLICK = 0.35
const FAR = 0.36
// How far the others rise while the front card is still in the hand.
const RISE = 0.72
const TILT = 5
const SHADE = 0.28
const RADIUS = 24

/**
 * The cards of a deck in motion. Every card has a place of its own on a spring, how
 * far aside it is and how deep in the deck, so any of them can be taken hold of while
 * the rest are still on their way.
 *
 * A card thrown aside is off to one side by the time it goes behind the others, and
 * one pulled out comes from behind them to the front the same way. onTurn hears about
 * it there, where no change of the page is seen on the card itself.
 */
export function deckMotion({ nodes, root, onTurn }) {
  let order = []
  let front = null
  let strip = 0
  let edges = 0
  let sizes = new Map()
  const limit = { x: 0, v: 0 }
  const cards = new Map()
  let frame = 0
  let last = 0
  let gone = false

  const reach = () => root().offsetWidth + 24
  const card = (id) => {
    if (!cards.has(id)) cards.set(id, { aside: { x: 0, v: 0 }, deep: { x: order.indexOf(id), v: 0 }, phase: 'rest', way: 1, z: 0 })
    return cards.get(id)
  }
  const top = () => edges * strip
  const height = (id) => sizes.get(id) || 0

  const draw = () => {
    const wide = reach()
    const line = top() + limit.x
    order.forEach((id, index) => {
      const node = nodes.get(id)
      if (!node) return
      const { aside, deep, phase, z } = card(id)
      const above = phase === 'held' || phase === 'thrown'
      const depth = clamp(deep.x, 0, edges + 0.6)
      const size = 1 - depth * SHRINK
      const turn = clamp(aside.x / wide, -1, 1) * TILT
      node.style.transform = `translate3d(${aside.x.toFixed(2)}px, ${(top() - depth * strip).toFixed(2)}px, 0) scale(${size.toFixed(4)}) rotate(${turn.toFixed(3)}deg)`
      node.style.zIndex = above ? order.length + 2 : phase === 'pulled' ? z : order.length - index
      // The last thing in a card is its shade. An opacity of its own costs no layout.
      node.lastElementChild.style.opacity = (clamp(depth, 0, 1) * SHADE).toFixed(3)
      // Further back than the edges that show, there is nothing to see or to draw.
      node.style.visibility = deep.x > edges + 0.5 && phase === 'rest' ? 'hidden' : ''
      // A card with more on it than the front one does not stick out underneath. Cut
      // off behind another card it can be straight, in sight it keeps its corners.
      const hides = index > 0 && phase !== 'pulled'
      const over = above ? 0 : (top() - depth * strip + height(id) * size - line) / size + (hides ? 6 : 0)
      node.style.clipPath = over <= 2 ? '' : hides ? `inset(-24px -24px ${over.toFixed(1)}px)` : `inset(0 0 ${over.toFixed(1)}px round ${RADIUS}px)`
    })
  }

  const turn = (id, entry) => {
    entry.deep = { x: order.indexOf(id), v: 0 }
    entry.phase = 'back'
    settleOn(order[0])
  }
  const settleOn = (id) => {
    if (front === id) return
    front = id
    root().style.height = `${top() + height(id)}px`
    onTurn(id)
  }

  const step = (time) => {
    const dt = last ? (time - last) / 1000 : 1 / 60
    last = time
    const wide = reach()
    const [held] = order.filter((id) => card(id).phase === 'held')
    const lifted = held ? RISE * clamp(Math.abs(card(held).aside.x) / wide, 0, 1) : 0
    let busy = false
    order.forEach((id, index) => {
      const entry = card(id)
      const { aside, deep, phase } = entry
      if (phase === 'thrown' || phase === 'pulled') {
        springStep(aside, entry.way * wide * 1.15, dt, 144, 24)
        if (aside.x * entry.way >= wide) {
          aside.x = entry.way * wide
          aside.v = 0
          turn(id, entry)
        }
      } else if (phase !== 'held') {
        springStep(aside, 0, dt, phase === 'back' ? 130 : 170, phase === 'back' ? 22.5 : 23)
      }
      if (phase === 'rest' || entry.phase === 'back') {
        springStep(deep, held && id !== held ? index - lifted : index, dt, held ? 500 : 144, held ? 44 : 21)
      }
      const done = Math.abs(aside.x) < 0.3 && Math.abs(aside.v) < 4 && Math.abs(deep.x - index) < 0.002 && Math.abs(deep.v) < 0.02
      if (done && entry.phase !== 'held') Object.assign(entry, { phase: 'rest', aside: { x: 0, v: 0 }, deep: { x: index, v: 0 } })
      else busy = true
    })
    springStep(limit, height(front), dt, 260, 32)
    if (Math.abs(limit.x - height(front)) < 0.3 && Math.abs(limit.v) < 4) Object.assign(limit, { x: height(front), v: 0 })
    else busy = true
    draw()
    frame = busy ? requestAnimationFrame(step) : 0
  }
  const run = () => {
    if (frame || gone) return
    last = 0
    frame = requestAnimationFrame(step)
  }
  /** Everything where it belongs, now. */
  const rest = () => {
    cancelAnimationFrame(frame)
    frame = 0
    order.forEach((id, index) => Object.assign(card(id), { phase: 'rest', aside: { x: 0, v: 0 }, deep: { x: index, v: 0 } }))
    settleOn(order[0])
    Object.assign(limit, { x: height(front), v: 0 })
    draw()
  }

  return {
    get order() {
      return order
    },
    /** Which cards there are, front first, and how the ones behind show. Takes effect at once. */
    place(next, shape) {
      gone = false
      const moved = !front || !next.includes(front) || next.length !== order.length || strip !== shape.strip || edges !== shape.edges
      order = next
      strip = shape.strip
      edges = shape.edges
      for (const id of [...cards.keys()]) if (!next.includes(id)) cards.delete(id)
      if (!front || !next.includes(front)) front = next[0]
      if (moved) rest()
    },
    measure(next) {
      sizes = next
      const size = `${top() + height(front)}px`
      if (root().style.height !== size) root().style.height = size
      if (!frame) Object.assign(limit, { x: height(front), v: 0 })
      draw()
    },
    /** Whether a finger on this card can take it: the front one, also in mid air, or one just thrown. */
    hold(id) {
      const entry = cards.get(id)
      if (!entry || entry.phase === 'pulled' || (id !== order[0] && entry.phase !== 'thrown')) return null
      return entry.aside.x
    },
    drag(id, x) {
      const entry = card(id)
      if (order[0] !== id) order = [id, ...order.filter((other) => other !== id)]
      entry.phase = 'held'
      entry.deep = { x: 0, v: 0 }
      entry.aside = { x, v: 0 }
      run()
    },
    /** Lets go at this speed, in pixels a millisecond. Returns whether the card goes to the back. */
    release(id, speed, { stay = false } = {}) {
      // Its league, or the whole deck, left in the middle of it.
      if (gone || !order.includes(id)) return false
      const entry = card(id)
      const way = Math.sign(entry.aside.x || speed || 1)
      const along = speed * way
      const away = !stay && (along > FLICK || (Math.abs(entry.aside.x) > reach() * FAR && along > -0.2))
      if (!away) {
        entry.phase = 'rest'
        entry.aside.v = stay ? 0 : speed * 1000
        if (still()) rest()
        else run()
        return false
      }
      order = [...order.slice(1), id]
      if (still()) rest()
      else {
        Object.assign(entry, { phase: 'thrown', way })
        entry.aside.v = way * Math.max(along * 1000, 500)
        run()
      }
      return true
    },
    /** Pulls a card out of the deck and puts it in front. */
    pick(id) {
      if (order[0] === id || !order.includes(id)) return
      const entry = card(id)
      const z = order.length - order.indexOf(id)
      const flying = entry.phase === 'thrown' || entry.phase === 'pulled'
      order = [id, ...order.filter((other) => other !== id)]
      if (still()) return rest()
      // One still on its way out only changes its mind about where it lands.
      if (!flying) Object.assign(entry, { phase: 'pulled', way: 1, z })
      return run()
    },
    /** The front card counts as chosen from now on, also with the last one still on its way out. */
    settle() {
      if (front !== order[0]) onTurn((front = order[0]))
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
      gone = true
    }
  }
}
