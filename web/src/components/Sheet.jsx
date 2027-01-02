import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import { release, tracker } from '../lib/drag.js'

const CLOSE_MS = 480
const DISMISS_PX = 110
// Pixels a millisecond, as the finger lets go.
const DISMISS_SPEED = 0.5
// How far past its own size a closed sheet rests. Matches styles.css.
const CLOSED_GAP = 40
// Closer than this to open, a touch is for the content and not to stop the sheet.
const MOVING_PX = 8

/**
 * A glass bottom sheet, or with side set, a panel pulled in from the right edge.
 * It closes from the button, the backdrop, the Escape key, or a drag toward the
 * edge it came from, by the grabber or by the content once that is scrolled to its
 * top. It stays mounted through its closing animation so the content does not
 * vanish before the sheet does.
 *
 * A drag moves the sheet with the finger and lets go at the finger's speed, and
 * takes hold of a sheet that is still on its way in. pull is a drag that began
 * outside, on the tab that pulls a side panel out (see SchedulePanel).
 */
export default function Sheet({ open, onClose, labelledBy, side = false, pull = null, children }) {
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const closeButton = useRef(null)
  const layer = useRef(null)
  const sheet = useRef(null)
  const backdrop = useRef(null)
  const body = useRef(null)
  const returnFocus = useRef(null)

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement
      // Opened again while it slides away, it still starts at the top.
      if (body.current) body.current.scrollTop = 0
      setMounted(true)
      return undefined
    }
    setVisible(false)
    const timer = setTimeout(() => setMounted(false), CLOSE_MS)
    return () => clearTimeout(timer)
  }, [open])

  // Two frames, so the closed position is painted once before the transition
  // to open starts. One frame is not always enough for the browser to commit it.
  useEffect(() => {
    if (!mounted || !open) return undefined
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setVisible(true))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [mounted, open])

  // Tied to open rather than mounted, so the page scrolls again while the sheet
  // slides away, and a second sheet opened meanwhile keeps the page locked.
  useEffect(() => {
    if (!open) return undefined
    document.body.classList.add('is-locked')
    return () => document.body.classList.remove('is-locked')
  }, [open])

  useEffect(() => {
    if (visible) {
      closeButton.current?.focus({ preventScroll: true })
      return undefined
    }
    if (!open && returnFocus.current instanceof HTMLElement) {
      returnFocus.current.focus({ preventScroll: true })
      returnFocus.current = null
    }
    return undefined
  }, [visible, open])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Down for a bottom sheet, right for a side panel: toward the edge it came from.
  // The distance goes straight to the sheet, so a drag draws nothing else again.
  const drag = useRef(null)
  const thrown = useRef(false)
  const size = () => (side ? sheet.current.offsetWidth : sheet.current.offsetHeight) + CLOSED_GAP
  const place = (offset) => {
    sheet.current.style.setProperty('--drag', `${offset}px`)
    backdrop.current.style.opacity = Math.max(0, 1 - offset / size())
  }
  const drawnAt = () => {
    const { m41, m42 } = new DOMMatrix(getComputedStyle(sheet.current).transform)
    return Math.max(0, side ? m41 : m42)
  }
  const grab = (at, time, offset = drawnAt()) => {
    drag.current = { start: at - offset, from: offset, offset, finger: tracker(at, time) }
    sheet.current.style.transition = 'none'
    backdrop.current.style.transition = 'none'
    place(offset)
  }
  /** Returns how far the finger is past the open position, 0 while the sheet follows it. */
  const follow = (at, time) => {
    if (!drag.current) return 0
    drag.current.finger.move(at, time)
    drag.current.offset = Math.max(0, at - drag.current.start)
    place(drag.current.offset)
    return Math.max(0, drag.current.start - at)
  }
  const letGo = (time, far) => {
    if (!drag.current) return
    const { from, offset, finger } = drag.current
    drag.current = null
    const speed = finger.speed(time)
    const away = speed > DISMISS_SPEED || (offset > (far ?? from + DISMISS_PX) && speed > -DISMISS_SPEED)
    sheet.current.style.transition = away
      ? release(size() - offset, speed, { seconds: CLOSE_MS / 1000 })
      : release(offset, -speed, { damping: 0.8, seconds: 0.55 })
    backdrop.current.style.transition = ''
    backdrop.current.style.opacity = ''
    sheet.current.style.setProperty('--drag', '0px')
    if (!away) return
    // At once, since it would spend a frame on the way back before it hears it is closed.
    thrown.current = true
    layer.current.classList.remove('is-open')
    onClose()
  }
  const hands = useRef({})
  hands.current = { drawnAt, grab, follow, letGo }

  // Opening and closing any other way have the stylesheet's own timing, also when it
  // closes by itself in the middle of a drag.
  useLayoutEffect(() => {
    if (open) thrown.current = false
    if (!sheet.current || thrown.current) return
    drag.current = null
    sheet.current.style.transition = ''
    backdrop.current.style.transition = ''
    backdrop.current.style.opacity = ''
  }, [open, mounted])

  // A drag on the content. The browser scrolls it unless the first move already
  // points the way the sheet leaves, with nothing left to scroll that way.
  useEffect(() => {
    const node = body.current
    if (!mounted || !node) return undefined
    let from = null
    let dragging = false
    const at = (touch) => (side ? touch.clientX : touch.clientY)
    // On a wide screen a sheet is a window in the middle, which does not slide.
    const slides = () => side || getComputedStyle(sheet.current.querySelector('.sheet-grip')).visibility === 'visible'
    const onStart = ({ touches, timeStamp }) => {
      from = touches.length === 1 ? touches[0] : null
      // Still on its way in, it stops under the finger.
      dragging = Boolean(from) && slides() && hands.current.drawnAt() > MOVING_PX
      if (dragging) hands.current.grab(at(from), timeStamp)
    }
    const onMove = (event) => {
      if (!from) return
      const [touch] = event.touches
      if (!dragging) {
        const along = at(touch) - at(from)
        const across = Math.abs(side ? touch.clientY - from.clientY : touch.clientX - from.clientX)
        if (along <= across || !event.cancelable || !slides() || (!side && node.scrollTop > 0)) {
          from = null
          return
        }
        dragging = true
        hands.current.grab(at(from), event.timeStamp)
      }
      event.preventDefault()
      const past = hands.current.follow(at(touch), event.timeStamp)
      // Turned around and past where the sheet stops, the same finger scrolls.
      if (!side) node.scrollTop = past
    }
    const onEnd = (event) => {
      from = null
      if (dragging) hands.current.letGo(event.timeStamp)
      dragging = false
    }
    node.addEventListener('touchstart', onStart, { passive: true })
    node.addEventListener('touchmove', onMove, { passive: false })
    node.addEventListener('touchend', onEnd)
    node.addEventListener('touchcancel', onEnd)
    return () => {
      node.removeEventListener('touchstart', onStart)
      node.removeEventListener('touchmove', onMove)
      node.removeEventListener('touchend', onEnd)
      node.removeEventListener('touchcancel', onEnd)
    }
  }, [mounted, side])

  // A drag that began on the tab goes on here once the panel is in the page, its
  // edge under the finger. One that is over by then opens it the usual way.
  useLayoutEffect(() => {
    if (!mounted || !open || !pull || pull.done) return
    const edge = sheet.current.offsetLeft
    const at = (x) => Math.min(x - edge, size())
    hands.current.grab(at(pull.x), pull.time, at(pull.x))
    pull.move = (x, time) => hands.current.follow(at(x), time)
    // Half the way out is enough to stay.
    pull.end = (time) => hands.current.letGo(time, size() / 2)
    setVisible(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, open, pull])

  if (!mounted) return null

  // Where the finger last lifted: a closing sheet still stops a second tap there.
  const rememberFinger = (event) => {
    event.currentTarget.style.setProperty('--finger-x', `${event.clientX}px`)
    event.currentTarget.style.setProperty('--finger-y', `${event.clientY}px`)
  }
  const position = (event) => (side ? event.clientX : event.clientY)

  const className = ['sheet', 'glass', 'glass-strong', side && 'is-side', scrolled && 'is-scrolled'].filter(Boolean).join(' ')

  return (
    <div className={visible ? 'sheet-layer is-open' : 'sheet-layer'} ref={layer} onPointerUpCapture={rememberFinger}>
      <div className="sheet-backdrop" ref={backdrop} onClick={onClose} aria-hidden="true" />
      <div className={className} ref={sheet} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <div
          className="sheet-grip"
          onPointerDown={(event) => {
            grab(position(event), event.timeStamp)
            event.currentTarget.setPointerCapture?.(event.pointerId)
          }}
          onPointerMove={(event) => follow(position(event), event.timeStamp)}
          onPointerUp={(event) => letGo(event.timeStamp)}
          onPointerCancel={(event) => letGo(event.timeStamp)}
          aria-hidden="true"
        />
        <button
          ref={closeButton}
          type="button"
          className="icon-btn sheet-close press"
          onClick={onClose}
          aria-label="Close"
        >
          <Icon name="close" strokeWidth={2.6} />
        </button>
        <div className="sheet-body" ref={body} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 6)}>
          {children}
        </div>
      </div>
    </div>
  )
}
