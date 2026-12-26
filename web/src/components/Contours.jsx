import { useEffect, useMemo, useRef } from 'react'
import { blend, radii, ringDrawer, waves } from '../lib/contours.js'

// Redrawing every other frame keeps the ripple smooth at a fraction of the work.
const FRAME_STEP = 2
// How long the rings keep rippling after the last touch, scroll, key press or
// pointer movement. Drawing them is nearly all the work an open app does.
const SETTLE_AFTER_MS = 30 * 1000
// How long they take to slow to a stop, and to get back up to speed.
const EASE_SECONDS = 2
// The most one redraw moves the ripple on, so a stalled page never makes it leap.
const MAX_STEP_SECONDS = 0.1
const ACTIVITY = ['pointerdown', 'pointermove', 'scroll', 'keydown']
const VIEW = 400

/**
 * Rippling topographic rings, shaped by values (your weekly scores) and colored
 * along colors from the center out. The rings move only while they are on
 * screen, the page is visible, nothing covers them, and the device allows
 * motion, and they ease to a stop once the app has been left alone for a while;
 * otherwise they hold still and nothing runs at all.
 */
export default function Contours({
  values,
  seed = 'season',
  colors = ['#d7ff3f', '#ff4fd8', '#3d7bff'],
  rings = 16,
  x = 0.5,
  y = 0.5,
  inner = 0.05,
  outer = 0.95,
  width = 1.3,
  squash = 1,
  animate = true,
  className
}) {
  const svg = useRef(null)
  const paths = useRef([])
  const key = (values || []).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const list = useMemo(() => waves(values, seed), [key, seed])
  const ring = useMemo(() => ringDrawer(list, { squash }), [list, squash])
  const sizes = useMemo(() => radii(rings, inner * VIEW, outer * VIEW), [rings, inner, outer])
  const depth = (index) => (rings === 1 ? 1 : index / (rings - 1))
  // The ripple's own clock: the time it has reached, how fast that runs, from 0
  // to 1, and when the app was last used. It outlives new scores, which reshape
  // the rings without waking them. Another league's rings start a new one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const clock = useMemo(() => ({ time: 0, speed: 1, usedAt: performance.now() }), [seed])
  const shape = (radius, index) => ring(x * VIEW, y * VIEW, radius, clock.time, depth(index))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shapes = useMemo(() => sizes.map(shape), [ring, sizes, x, y, clock])

  useEffect(() => {
    if (!animate || !svg.current) return undefined
    let frame = 0
    let count = 0
    let drawnAt = 0
    let onScreen = true
    const draw = (now) => {
      const settling = now - clock.usedAt > SETTLE_AFTER_MS
      frame = settling && !clock.speed ? 0 : requestAnimationFrame(draw)
      if (!frame || count++ % FRAME_STEP) return
      drawnAt ||= now
      const step = Math.min((now - drawnAt) / 1000, MAX_STEP_SECONDS)
      drawnAt = now
      const change = step / EASE_SECONDS
      clock.speed = settling ? Math.max(0, clock.speed - change) : Math.min(1, clock.speed + change)
      clock.time += step * clock.speed
      sizes.forEach((radius, index) => paths.current[index]?.setAttribute('d', shape(radius, index)))
    }
    const lessMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    // Nothing to animate behind a sheet: the page under one is marked inert.
    const inView = () => onScreen && !document.hidden && !lessMotion?.matches && !svg.current?.closest('[inert]')
    let seen = inView()
    const start = () => {
      if (!seen || frame) return
      count = 0
      drawnAt = 0
      frame = requestAnimationFrame(draw)
    }
    const wake = () => {
      clock.usedAt = performance.now()
      start()
    }
    // Starts the loop, or stops it outright, whenever one of these changes.
    // Coming back into view counts as using the app.
    const update = () => {
      const before = seen
      seen = inView()
      if (seen && !before) wake()
      if (seen) return
      cancelAnimationFrame(frame)
      frame = 0
    }
    const screen = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1).isIntersecting
      update()
    })
    screen.observe(svg.current)
    const cover = new MutationObserver(update)
    for (let node = svg.current; node; node = node.parentElement) cover.observe(node, { attributeFilter: ['inert'] })
    document.addEventListener('visibilitychange', update)
    lessMotion?.addEventListener('change', update)
    for (const type of ACTIVITY) window.addEventListener(type, wake, { passive: true, capture: true })
    start()
    return () => {
      cancelAnimationFrame(frame)
      screen.disconnect()
      cover.disconnect()
      document.removeEventListener('visibilitychange', update)
      lessMotion?.removeEventListener('change', update)
      for (const type of ACTIVITY) window.removeEventListener(type, wake, { capture: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, ring, sizes, x, y, clock])

  return (
    <svg
      ref={svg}
      className={['contours', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map((d, index) => (
        <path
          key={index}
          ref={(element) => {
            paths.current[index] = element
          }}
          d={d}
          fill="none"
          stroke={blend(colors, depth(index))}
          strokeWidth={width}
          strokeOpacity={0.95 - depth(index) * 0.45}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}
