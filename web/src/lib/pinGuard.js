/**
 * Wrong PIN lockouts on this device.
 *
 * Every fifth wrong PIN in a row locks the PIN screen: five minutes after the
 * fifth, an hour after the tenth, and from the fifteenth on, a full day after
 * every wrong PIN. A right PIN clears the count.
 *
 * This slows down anyone guessing on the screen. It cannot stop someone who
 * copies the encrypted file and guesses on their own computer, which is why the
 * key is slow to make; the README says more.
 */

const KEY = 'league-desk:pin-guard'
export const TRIES = 5
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** How long the screen locks after the given number of wrong PINs in a row. */
export function waitAfter(fails) {
  if (fails >= 3 * TRIES) return 24 * HOUR
  if (fails % TRIES !== 0) return 0
  return fails === TRIES ? 5 * MINUTE : HOUR
}

/** The state after one more wrong PIN at time now. */
export function failed(state, now) {
  const fails = (state?.fails || 0) + 1
  const wait = waitAfter(fails)
  return { fails, until: wait ? now + wait : null }
}

/** Time left on a lock, or 0 when the PIN can be entered. */
export function remaining(state, now) {
  return state?.until && state.until > now ? state.until - now : 0
}

/** Wrong PINs left before the next lock, and how long that lock lasts. */
export function nextLock(state) {
  const fails = state?.fails || 0
  let left = 1
  while (!waitAfter(fails + left)) left++
  return { left, wait: waitAfter(fails + left) }
}

/** "4:59" under an hour, "23 h 59 m" over. */
export function formatWait(ms) {
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 3600) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const minutes = Math.ceil(seconds / 60)
  return `${Math.floor(minutes / 60)} h ${minutes % 60} m`
}

/** "5 minute", "1 hour", "24 hour", for "a 5 minute lock". */
export function waitLabel(ms) {
  return ms < HOUR ? `${Math.round(ms / MINUTE)} minute` : `${Math.round(ms / HOUR)} hour`
}

export function readGuard() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    return saved && Number.isFinite(saved.fails) ? saved : { fails: 0, until: null }
  } catch {
    return { fails: 0, until: null }
  }
}

export function writeGuard(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // Storage is off, so the count lasts only while the page is open.
  }
}

export function clearGuard() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing saved.
  }
}
