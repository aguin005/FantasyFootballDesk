// The service worker opens the app from its saved copy and saves a new build
// behind it, so the build on screen can be one deploy behind the data it loads.
// These two move it on, and neither reloads a page someone is using.

// A shorter trip to another app and back keeps an open sheet or a half built trade.
const AWAY_MS = 5 * 60 * 1000
const CRASHED = 'league-desk:crashed'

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
      const saved = await caches.match(page)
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

/**
 * An old build that cannot read newer data leaves a blank screen, and a reload
 * brings the new build. Once per session, so a crash the reload does not cure
 * cannot loop.
 */
export function reloadAfterCrash(error) {
  console.error(error)
  try {
    if (sessionStorage.getItem(CRASHED)) return
    sessionStorage.setItem(CRASHED, '1')
  } catch {
    // Without a way to remember it, a second reload could follow the first.
    return
  }
  window.location.reload()
}
