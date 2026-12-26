// The service worker opens the app from its saved copy and saves a new build
// behind it, so the build on screen can be one deploy behind the data it loads.
// These move it on, and none of them reloads a page someone is using.

// A shorter trip to another app and back keeps an open sheet or a half built trade.
const AWAY_MS = 5 * 60 * 1000
const RELOADED = 'league-desk:reloaded'

/** Moves to the saved build, if it is another one, on coming back after a while away. */
export function watchForNewBuild() {
  let leftAt = Infinity
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      leftAt = Date.now()
      return
    }
    if (Date.now() - leftAt < AWAY_MS) return
    const page = new URL(import.meta.env.BASE_URL, window.location.href).href
    try {
      const saved = await caches.match(page, { cacheName: 'league-desk-v1' })
      // Not a reload, which the worker takes as a wish to wait for the network.
      if (saved && !isThisBuild(await saved.text())) window.location.replace(page)
    } catch {
      // Nothing saved to move to.
    }
  })
}

/** Whether a page names the same scripts and styles as the one on screen. */
function isThisBuild(html) {
  return [...document.querySelectorAll('script[src], link[rel="stylesheet"]')].every((tag) =>
    html.includes(tag.getAttribute('src') || tag.getAttribute('href'))
  )
}

/** An old build that cannot read newer data leaves a blank screen, so it moves on. */
export function reloadAfterCrash(error) {
  console.error(error)
  reloadOnce()
}

/**
 * Reloads to bring the new build. Once per session, so when the reload does not
 * help, or the new build has not reached the host yet, it cannot loop.
 */
export function reloadOnce() {
  try {
    if (sessionStorage.getItem(RELOADED)) return
    sessionStorage.setItem(RELOADED, '1')
  } catch {
    // Without a way to remember it, a second reload could follow the first.
    return
  }
  window.location.reload()
}
