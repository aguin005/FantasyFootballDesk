import { useCallback, useEffect, useRef, useState } from 'react'
import { readSetting, writeSetting } from './storage.js'

// How long nothing has to happen on screen before a hint moves.
const QUIET_MS = 1300
// What the bars at the top and the bottom cover, and a little.
const BARS = 110

/**
 * Whether to point out a gesture nobody can see, once ever. The words are there from
 * the first look and go for good when the gesture is used, they are waved away, or the
 * screen is left. The thing itself moves a little one time, once the screen has been
 * quiet for a moment, and from then on the hint counts as given.
 *
 * names() are the hints to choose from, the first one not given yet wins. find(name) is
 * what moves, which has to be in view, and blocked holds it back, under an open sheet.
 */
export function useHint(names, find, blocked = false) {
  const [hint, setHint] = useState(() => names().find((name) => !readSetting(`hint-${name}`, false)) ?? null)
  const [moving, setMoving] = useState(false)
  const moved = useRef(false)
  const latest = useRef(find)
  latest.current = find

  /** The gesture was used, or its hint waved away. */
  const done = useCallback((name) => {
    if (!readSetting(`hint-${name}`, false)) writeSetting(`hint-${name}`, true)
    setMoving(false)
    setHint((current) => (current === name ? null : current))
  }, [])

  useEffect(() => {
    if (!hint || blocked || moved.current) return undefined
    let timer = 0
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const box = latest.current(hint)?.getBoundingClientRect()
        const middle = box ? (box.top + box.bottom) / 2 : 0
        if (document.hidden || middle < BARS || middle > window.innerHeight - BARS) return wait()
        moved.current = true
        writeSetting(`hint-${hint}`, true)
        setMoving(true)
        return undefined
      }, QUIET_MS)
    }
    const active = ['pointerdown', 'pointermove', 'scroll', 'keydown', 'touchmove']
    for (const type of active) window.addEventListener(type, wait, { capture: true, passive: true })
    wait()
    return () => {
      clearTimeout(timer)
      for (const type of active) window.removeEventListener(type, wait, { capture: true })
    }
  }, [hint, blocked])

  // A finger takes over from the movement at once.
  useEffect(() => {
    if (!moving) return undefined
    const stop = () => setMoving(false)
    window.addEventListener('pointerdown', stop, { capture: true })
    return () => window.removeEventListener('pointerdown', stop, { capture: true })
  }, [moving])

  return { hint, moving: moving ? hint : null, done }
}
