import { useEffect, useMemo, useRef } from 'react'
import { blend, radii, ringDrawer, waves } from '../lib/contours.js'

// Redrawing every other frame keeps the ripple smooth at a fraction of the work.
const FRAME_STEP = 2
const VIEW = 400

/**
 * Rippling topographic rings, shaped by values (your weekly scores) and colored
 * along colors from the center out. The rings move only while they are on
 * screen, the page is visible, nothing covers them, and the device allows
 * motion; otherwise they hold still and nothing runs at all.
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

  useEffect(() => {
    if (!animate || !svg.current) return undefined
    let frame = 0
    let count = 0
    let onScreen = true
    const start = performance.now()
    const draw = (now) => {
      frame = requestAnimationFrame(draw)
      if (count++ % FRAME_STEP) return
      const t = (now - start) / 1000
      sizes.forEach((radius, index) => {
        paths.current[index]?.setAttribute('d', ring(x * VIEW, y * VIEW, radius, t, depth(index)))
      })
    }
    const lessMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    // Starts the loop, or stops it outright, whenever one of these changes.
    const update = () => {
      // Nothing to animate behind a sheet: the page under one is marked inert.
      const moving = onScreen && !document.hidden && !lessMotion?.matches && !svg.current?.closest('[inert]')
      if (moving && !frame) frame = requestAnimationFrame(draw)
      if (moving) return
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
    update()
    return () => {
      cancelAnimationFrame(frame)
      screen.disconnect()
      cover.disconnect()
      document.removeEventListener('visibilitychange', update)
      lessMotion?.removeEventListener('change', update)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, ring, sizes, x, y])

  return (
    <svg
      ref={svg}
      className={['contours', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {sizes.map((radius, index) => (
        <path
          key={index}
          ref={(element) => {
            paths.current[index] = element
          }}
          d={ring(x * VIEW, y * VIEW, radius, 0, depth(index))}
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
