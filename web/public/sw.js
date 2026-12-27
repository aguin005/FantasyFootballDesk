/*
 * Offline support for the installed app.
 *
 * The page opens from the saved copy at once and is checked against the network
 * behind it, so a new deploy shows up on the next launch. The data is network
 * first, so a fresh refresh always wins when there is a connection. Build assets
 * carry a content hash in their file names, so they never change under the same
 * URL and are safe to serve from cache first.
 *
 * Only same origin requests are touched. Headshots come from ESPN and Sleeper,
 * and caching opaque cross origin images would eat storage quota for little gain.
 */

const CACHE = 'league-desk-v1'
const PAGE = self.registration.scope
// Present while the saved page can open and nothing newer has been seen. It goes
// the moment a newer page is seen and comes back once that one is saved, so a build
// that cannot be saved, on a full disk say, never leaves an old one opening first.
const LATEST = `${PAGE}?latest`
// Without that mark the page is network first. On a connection that has all but
// stalled, the saved page still opens after this long instead of a blank screen.
const PAGE_WAIT_MS = 2500
// Fonts not saved yet are fetched this long after the rest, since the screen is
// still waiting for its data and they would share a slow connection with it.
const FONTS_WAIT_MS = 5000

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // Other apps share this address and its caches, so only clear our own.
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('league-desk-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
  // The visit that installs the worker loaded its page without it, so the page is
  // saved here. Nothing waits for this, since a launch would then wait too, and if
  // it is cut short the next launch is network first and saves the page itself.
  fetch(PAGE)
    .then(savePage)
    .catch(() => {})
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (/\/data\/dashboard[^/]*\.json$/.test(url.pathname)) return event.respondWith(dataIfChanged(event, url))

  if (url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(request.url))
  } else if (request.mode === 'navigate' && url.origin + url.pathname === PAGE) {
    event.respondWith(openPage(event))
  } else {
    event.respondWith(networkFirst(event, url))
  }
})

// Downloads under way, so the page and savePage asking for one file share it.
const loading = new Map()

async function cacheFirst(url) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(url)
  if (hit) return hit
  if (!loading.has(url)) {
    const download = fetch(url).then(async (response) => {
      if (response.ok) await store(cache, url, response.clone())
      return response
    })
    loading.set(url, download)
    const done = () => loading.delete(url)
    download.then(done, done)
  }
  return (await loading.get(url)).clone()
}

/** Saves a response. A full disk is no reason to withhold it from the page. */
async function store(cache, key, response) {
  try {
    await cache.put(key, response)
  } catch (error) {
    if (error.name !== 'QuotaExceededError') throw error
  }
}

async function openPage(event) {
  const { request } = event
  const cache = await caches.open(CACHE)
  const fresh = fetch(request)
  // Keeps the worker alive until the answer has been saved, however slow it is.
  event.waitUntil(fresh.then((response) => savePage(response.clone())).catch(() => {}))

  const [saved, latest] = await Promise.all([cache.match(PAGE), cache.match(LATEST)])
  if (!saved) return fresh
  // Reloading by hand asks for the newest page, so that waits for the network. A
  // browser that does not tell a reload apart opens the saved page then too.
  if (!request.isReloadNavigation && latest && (await hasAll(cache, pageAssets(await saved.clone().text())))) return saved
  return Promise.race([fresh.catch(() => saved), new Promise((resolve) => setTimeout(() => resolve(saved), PAGE_WAIT_MS))])
}

/**
 * Saves the page once every asset it needs is saved, so the saved page never
 * points at a missing file. Until then the page before it stays, with its assets.
 * The first page has none before it to keep, so only its scripts and styles are
 * needed. Its text shows in the system font until a visit has saved the fonts.
 */
async function savePage(response) {
  if (!response.ok || response.redirected) return
  const html = await response.clone().text()
  const assets = pageAssets(html)
  // Not the app: some other page answered in its place.
  if (!assets.length) return
  const cache = await caches.open(CACHE)
  const isSaved = async () => (await (await cache.match(PAGE))?.text()) === html
  if (!(await isSaved())) await cache.delete(LATEST)

  const fonts = []
  for (const url of assets.filter((asset) => asset.endsWith('.css'))) {
    const css = await (await cacheFirst(url)).text()
    // Written as "./name". An image drawn inside the styles has urls of its own.
    for (const [, file] of css.matchAll(/url\(["']?(\.\/[^"')]+)/g)) fonts.push(new URL(file, url).href)
  }
  await Promise.all(assets.map(cacheFirst))
  // Saved ahead of the fonts, since a short visit can end during the wait for them.
  const first = !(await cache.match(PAGE)) && (await hasAll(cache, assets))
  if (first) {
    await store(cache, PAGE, response)
    await store(cache, LATEST, new Response())
  }
  if (!(await hasAll(cache, fonts))) await new Promise((resolve) => setTimeout(resolve, FONTS_WAIT_MS))
  await Promise.all(fonts.map(cacheFirst))
  if (first) return
  assets.push(...fonts)

  if (!(await hasAll(cache, assets))) return
  if (await isSaved()) await dropOlderBuilds(cache, assets)
  else await cache.put(PAGE, response)
  await cache.put(LATEST, new Response())
}

/** The scripts and styles a page names, as full URLs. */
function pageAssets(html) {
  return [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map(([, file]) => new URL(file, PAGE).href)
}

async function hasAll(cache, urls) {
  const hits = await Promise.all(urls.map((url) => cache.match(url)))
  return hits.every(Boolean)
}

/**
 * Every deploy that changes the code names its files with a new hash, and the
 * old ones would otherwise stay in the cache for good. They go on the first launch
 * that finds the saved page unchanged, not when a new page is saved, since the
 * page on screen at that moment is still the old build. Another copy of this app on
 * the same site shares the cache, so only files under this one's address go.
 */
async function dropOlderBuilds(cache, assets) {
  for (const { url } of await cache.keys()) {
    if (url.startsWith(`${PAGE}assets/`) && !assets.includes(url)) await cache.delete(url)
  }
}

async function networkFirst(event, url) {
  const { request } = event
  const cache = await caches.open(CACHE)
  // The data URL carries a cache busting query string, so it is stored under its
  // bare path. Otherwise every refresh would add another copy and none would match.
  const key = url.origin + url.pathname
  const saved = () => cache.match(key).then((hit) => hit || (request.mode === 'navigate' ? cache.match(PAGE) : undefined))

  const fresh = fetch(request).then(async (response) => {
    if (response.ok) await store(cache, key, response.clone())
    return response
  })

  // Data waits for the network however long it takes, since the app already has
  // the saved copy on screen. Only a page falls back on a timer.
  if (request.mode !== 'navigate') {
    try {
      return await fresh
    } catch (error) {
      const hit = await saved()
      if (hit) return hit
      throw error
    }
  }

  const hit = await saved()
  if (!hit) return fresh
  // Keeps the worker alive until the slow answer has been cached.
  event.waitUntil(fresh.catch(() => {}))
  return Promise.race([fresh.catch(() => hit), new Promise((resolve) => setTimeout(() => resolve(hit), PAGE_WAIT_MS))])
}

/**
 * The data, sent only if it changed. The host gets the tag it gave the saved copy,
 * and if its file still has that tag it can answer 304 without the file, so the
 * page gets the saved copy. A host that does not do this sends the file as always.
 */
async function dataIfChanged(event, url) {
  const { request } = event
  const cache = await caches.open(CACHE)
  const saved = await cache.match(url.origin + url.pathname).catch(() => null)
  const tag = saved?.headers.get('etag')
  // The app adds "changed" when it already knows of newer data, so a host that
  // kept the tag of the old file cannot hold the app on it.
  if (!tag || request.mode === 'navigate' || url.searchParams.has('changed')) return networkFirst(event, url)

  const asking = new Request(request, { cache: 'no-store', headers: { 'If-None-Match': tag } })
  const response = await networkFirst({ request: asking }, url)
  if (response.status !== 304) return response
  try {
    await saved.clone().json()
    return saved
  } catch {
    // The saved copy cannot be read, so the file is needed after all.
    return networkFirst(event, url)
  }
}
