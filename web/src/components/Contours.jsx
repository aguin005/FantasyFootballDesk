import { useEffect, useMemo, useRef } from 'react'
import { blend, radii, ringPath, waves } from '../lib/contours.js'

// Redrawing every other frame keeps the ripple smooth at a fraction of the work.
const FRAME_STEP = 2
const VIEW = 400

/** True when the device asks for less motion. */
function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * Rippling topographic rings, shaped by values (your weekly scores) and colored
 * along colors from the center out. The rings move only while they are on
 * screen, the page is visible, nothing covers them, and the device allows
 * motion; otherwise they hold still, drawn once.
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
  const sizes = useMemo(() => radii(rings, inner * VIEW, outer * VIEW), [rings, inner, outer])
  const depth = (index) => (rings === 1 ? 1 : index / (rings - 1))

  useEffect(() => {
    if (!animate || reducedMotion() || !svg.current) return undefined
    let frame = 0
    let count = 0
    let onScreen = true
    const start = performance.now()
    const draw = (now) => {
      frame = requestAnimationFrame(draw)
      // Nothing to animate behind a sheet: the page under one is marked inert.
      if (!onScreen || document.hidden || svg.current?.closest('[inert]') || count++ % FRAME_STEP) return
      const t = (now - start) / 1000
      sizes.forEach((radius, index) => {
        paths.current[index]?.setAttribute('d', ringPath(x * VIEW, y * VIEW, radius, list, t, depth(index), { squash }))
      })
    }
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
    })
    observer.observe(svg.current)
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, list, sizes, x, y, squash])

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
          d={ringPath(x * VIEW, y * VIEW, radius, list, 0, depth(index), { squash })}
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
