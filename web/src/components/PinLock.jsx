import { useCallback, useEffect, useRef, useState } from 'react'
import Contours from './Contours.jsx'
import Icon from './Icon.jsx'
import { PIN_LENGTH } from '../lib/lock.js'
import { clearGuard, failed, formatWait, nextLock, readGuard, remaining, waitLabel, writeGuard } from '../lib/pinGuard.js'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', null, '0', 'delete']

/**
 * The PIN screen, in front of a dashboard locked with a PIN. Six digits from
 * the keypad or a keyboard, checked as soon as the sixth goes in. Wrong PINs
 * count toward a lock on this device: five minutes after the fifth in a row, an
 * hour after the tenth, and a day after every one from the fifteenth on.
 */
export default function PinLock({ onUnlock }) {
  const [digits, setDigits] = useState('')
  const [checking, setChecking] = useState(false)
  const [wrong, setWrong] = useState(false)
  const [guard, setGuard] = useState(readGuard)
  const [now, setNow] = useState(() => Date.now())
  const wait = remaining(guard, now)
  // The latest state, for key presses. A listener set up on an earlier render
  // would otherwise still think a check was running and drop the first digits
  // typed right after a wrong PIN.
  const latest = useRef({ checking, guard })
  latest.current = { checking, guard }

  // The countdown ticks while the screen is locked.
  useEffect(() => {
    if (!wait) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [wait])

  const press = useCallback((key) => {
    if (latest.current.checking || remaining(latest.current.guard, Date.now())) return
    setWrong(false)
    setDigits((current) => (key === 'delete' ? current.slice(0, -1) : (current + key).slice(0, PIN_LENGTH)))
  }, [])

  // Checked as soon as the last digit goes in.
  useEffect(() => {
    if (digits.length !== PIN_LENGTH) return undefined
    let live = true
    setChecking(true)
    onUnlock(digits).then((right) => {
      if (!live) return
      if (right) {
        clearGuard()
        return
      }
      const next = failed(guard, Date.now())
      writeGuard(next)
      setGuard(next)
      setNow(Date.now())
      setWrong(true)
      setDigits('')
      setChecking(false)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits])

  useEffect(() => {
    const onKey = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (/^\d$/.test(event.key)) {
        // Held a moment too long, a key repeats itself, and six of one digit would count as a wrong PIN.
        if (!event.repeat) press(event.key)
      } else if (event.key === 'Backspace') press('delete')
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [press])

  const upcoming = nextLock(guard)
  const message = wait
    ? `Too many wrong PINs. Try again in ${formatWait(wait)}.`
    : checking
      ? 'Checking…'
      : wrong
        ? `Wrong PIN. ${upcoming.left} more ${upcoming.left === 1 ? 'try' : 'tries'} before a ${waitLabel(upcoming.wait)} lock.`
        : ''

  return (
    <main className="pin" aria-labelledby="pin-title">
      <Contours className="pin-rings" seed="league-desk-pin" colors={['#d7ff3f', '#2fe6ff', '#8b5cff', '#ff4fd8']} rings={20} y={0.3} />
      <div className="grain" aria-hidden="true" />
      <div className="pin-box">
        <span className="pin-badge" aria-hidden="true">
          <Icon name="lock" strokeWidth={2.2} />
        </span>
        <p className="pin-kicker">League Desk</p>
        <h1 id="pin-title" className="pin-title">
          Enter your PIN
        </h1>
        <div
          className={['pin-dots', wrong && 'is-wrong', checking && 'is-checking'].filter(Boolean).join(' ')}
          role="img"
          aria-label={`${digits.length} of ${PIN_LENGTH} digits entered`}
        >
          {Array.from({ length: PIN_LENGTH }, (_, index) => (
            <span key={index} className={index < digits.length ? 'is-filled' : undefined} />
          ))}
        </div>
        <p className={wait ? 'pin-message is-locked' : 'pin-message'} role="status" aria-live="polite">
          {message}
        </p>
        <div className="pin-pad">
          {KEYS.map((key, index) =>
            key === null ? (
              <span key={index} />
            ) : (
              <button
                key={key}
                type="button"
                className={key === 'delete' ? 'pin-key is-delete press' : 'pin-key press'}
                onClick={() => press(key)}
                disabled={checking || Boolean(wait) || (key === 'delete' && digits.length === 0)}
                aria-label={key === 'delete' ? 'Delete' : key}
              >
                {key === 'delete' ? <Icon name="backspace" strokeWidth={2} /> : key}
              </button>
            )
          )}
        </div>
      </div>
    </main>
  )
}
