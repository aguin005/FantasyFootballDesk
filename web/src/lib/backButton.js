import { useEffect, useRef } from 'react'

/**
 * The phone's back button, or a swipe from the edge, closes the open sheet instead
 * of leaving the app.
 *
 * While a sheet is open the history holds one entry more. Going back uses it up,
 * and closing the sheet any other way takes it out again, so back never has to be
 * pressed twice. The entry carries a mark, which outlives a reload: an app that
 * starts on it, with no sheet open, steps off it.
 */
const MARK = 'sheet'
const marked = () => Boolean(window.history.state?.[MARK])

export function useBackCloses(open, onClose) {
  const latest = useRef({ open, onClose })
  latest.current = { open, onClose }
  // A step back that this hook asked for is still under way. It takes a moment, and
  // a sheet opened meanwhile has to wait for it before it adds its own entry.
  const stepping = useRef(false)

  const settle = useRef(() => {
    if (stepping.current || marked() === latest.current.open) return
    if (latest.current.open) window.history.pushState({ ...window.history.state, [MARK]: true }, '')
    else {
      stepping.current = true
      window.history.back()
    }
  }).current

  // One sheet can close as another opens, so this waits until both are done.
  useEffect(() => {
    const timer = setTimeout(settle)
    return () => clearTimeout(timer)
  }, [open, settle])

  useEffect(() => {
    const onPop = (event) => {
      const asked = stepping.current
      stepping.current = false
      if (asked || marked() || !latest.current.open) {
        settle()
        return
      }
      if (event.hasUAVisualTransition) {
        // Safari has already slid the page without the sheet into view.
        const page = document.documentElement
        page.classList.add('is-swiped-back')
        setTimeout(() => page.classList.remove('is-swiped-back'), 600)
      }
      latest.current.onClose()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [settle])
}
