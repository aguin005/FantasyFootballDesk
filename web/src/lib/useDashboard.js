import { useCallback, useEffect, useRef, useState } from 'react'
import { DATA_FILE } from './dataFile.js'
import { fromBase64, isSealed, open, openWithPin, toBase64 } from './lock.js'
import { reloadOnce } from './newBuild.js'

const DATA_URL = `${import.meta.env.BASE_URL}data/${DATA_FILE}`
const STAMP_URL = `${import.meta.env.BASE_URL}data/stamp.json`
// The key made from your PIN, kept on this device once you have entered it.
const KEY_STORE = 'league-desk:key'
// The service worker's cache. Must match CACHE in web/public/sw.js.
const CACHE = 'league-desk-v1'

// How often the open app asks whether newer data has been published. The answer
// is a few bytes, and the full file is only downloaded when it says yes.
const CHECK_EVERY_MS = 60 * 1000
// A copy published before the stamp existed has none, so the full file is
// fetched on this slower clock instead.
const WITHOUT_STAMP_MS = 10 * 60 * 1000

/**
 * Loads dashboard.json and keeps it fresh.
 *
 * The copy saved for offline use is shown at once, so the app opens on real
 * content instead of a loading screen, and the network's answer replaces it a
 * moment later. cached is true for that moment. While the app is on screen it
 * checks every minute for a newer refresh and loads it without being asked.
 *
 * When the file is locked with a PIN, it is opened with the key this device kept
 * from the last time the PIN was entered. Without a key, or with one that no
 * longer fits because the PIN changed, locked holds the sealed file until
 * unlock(pin) opens it. lock() forgets the key on this device.
 *
 * A failed refresh never throws away data that already loaded. Showing the last
 * good copy with a note is more useful than an error screen, especially offline.
 * reload() resolves to the new data, or null when the fetch failed.
 */
export function useDashboard() {
  const [state, setState] = useState({ data: null, error: null, refreshing: false, cached: false, locked: null, sealed: false })
  const lastFetch = useRef(0)
  const inFlight = useRef(null)
  const generatedAt = useRef(null)
  const lockedRef = useRef(null)
  const envelope = useRef(null)
  generatedAt.current = state.data?.generatedAt || null
  lockedRef.current = state.locked

  const load = useCallback(({ changed } = {}) => {
    if (inFlight.current) return inFlight.current
    setState((current) => ({ ...current, refreshing: true }))

    inFlight.current = fetch(`${DATA_URL}?t=${Date.now()}${changed ? '&changed' : ''}`, { cache: 'no-store' })
      .then(async (response) => {
        // The first load of a visit finding no file may be an old build after a rename.
        if (response.status === 404 && !lastFetch.current) reloadOnce()
        if (!response.ok) throw loadError(response.status === 404 ? 'missing' : 'server', response.status)
        const copy = lastFetch.current ? null : response.clone()
        try {
          const raw = await response.json()
          if (copy) saveFirst(copy)
          return raw
        } catch {
          throw loadError('corrupt')
        }
      })
      .then(async (raw) => {
        lastFetch.current = Date.now()
        const { data, locked } = await reveal(raw, envelope)
        if (locked) {
          setState({ data: null, error: null, refreshing: false, cached: false, locked, sealed: true })
          return null
        }
        setState({ data, error: null, refreshing: false, cached: false, locked: null, sealed: isSealed(raw) })
        return data
      })
      .catch((error) => {
        const kind = error.kind || (navigator.onLine === false ? 'offline' : 'network')
        setState((current) => ({ ...current, error: { kind, status: error.status }, refreshing: false, cached: false }))
        return null
      })
      .finally(() => {
        inFlight.current = null
      })

    return inFlight.current
  }, [])

  /**
   * Loads the full file only when the published stamp differs from what is on screen.
   * changed tells the service worker not to settle for the copy it saved.
   */
  const check = useCallback(async () => {
    // A locked screen has nothing to refresh until the PIN goes in.
    if (inFlight.current || lockedRef.current || document.visibilityState === 'hidden') return
    const published = await readStamp()
    if (published === undefined) {
      if (Date.now() - lastFetch.current > WITHOUT_STAMP_MS) load({ changed: true })
    } else if (published && published !== generatedAt.current) {
      load({ changed: true })
    }
  }, [load])

  /** Opens the locked file with a PIN. Resolves to whether it was the right one. */
  const unlock = useCallback(async (pin) => {
    const sealedFile = lockedRef.current
    if (!sealedFile) return true
    try {
      const { value, key } = await openWithPin(sealedFile, pin)
      storeKey(key)
      setState({ data: value, error: null, refreshing: false, cached: false, locked: null, sealed: true })
      return true
    } catch {
      return false
    }
  }, [])

  /** Forgets the key on this device and shows the PIN screen. */
  const lock = useCallback(() => {
    forgetKey()
    if (envelope.current) setState((current) => ({ ...current, data: null, cached: false, locked: envelope.current, sealed: true }))
  }, [])

  useEffect(() => {
    readCached().then(async (raw) => {
      if (!raw) return
      const { data, locked } = await reveal(raw, envelope)
      setState((current) => {
        if (current.data || current.locked) return current
        return locked ? { ...current, locked, sealed: true } : { ...current, data, cached: true, sealed: isSealed(raw) }
      })
    })
    load()

    const timer = setInterval(check, CHECK_EVERY_MS)
    const onReturn = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('online', load)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('online', load)
    }
  }, [load, check])

  return { ...state, reload: load, unlock, lock }
}

/**
 * The data inside a file: as it is when it was published open, or opened with
 * the key kept on this device. locked is the sealed file when there is no key,
 * or the key no longer fits. The latest sealed file is kept in envelope, for
 * lock() to fall back on.
 */
async function reveal(raw, envelope) {
  if (!isSealed(raw)) return { data: raw }
  envelope.current = raw
  const key = readKey()
  if (key) {
    try {
      return { data: await open(raw, key) }
    } catch {
      // The PIN changed since this device kept its key.
      forgetKey()
    }
  }
  return { locked: raw }
}

// The key for this visit, only when it could not be stored. Without it, every
// refresh would find no key and ask for the PIN again.
let visitKey = null

function readKey() {
  try {
    const saved = localStorage.getItem(KEY_STORE)
    return saved ? fromBase64(saved) : visitKey
  } catch {
    return visitKey
  }
}

function storeKey(key) {
  try {
    localStorage.setItem(KEY_STORE, toBase64(key))
  } catch {
    // Storage is off or full, so the PIN is asked for again next visit.
    visitKey = key
  }
}

function forgetKey() {
  visitKey = null
  try {
    localStorage.removeItem(KEY_STORE)
  } catch {
    // Nothing kept.
  }
}

/**
 * When the published data was generated. Undefined when there is no stamp to
 * read, which is different from null, a stamp that could not be fetched just now.
 */
async function readStamp() {
  try {
    const response = await fetch(`${STAMP_URL}?t=${Date.now()}`, { cache: 'no-store' })
    if (response.status === 404) return undefined
    if (!response.ok) return null
    // A host that answers a missing file with its home page has no stamp either.
    const stamp = await response.json().catch(() => null)
    return typeof stamp?.generatedAt === 'string' ? stamp.generatedAt : undefined
  } catch {
    return null
  }
}

/**
 * Saves the first download as it came, sealed if it is sealed, when there is no
 * saved copy. The first visit asks for the data before the service worker is
 * running, so the worker never sees that answer, and the next launch would have
 * nothing to open on. A controller on the page is no sign that it did: the worker
 * takes the page over while the download is still under way.
 */
async function saveFirst(response) {
  try {
    // Without a worker nothing would keep the copy up to date.
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    await navigator.serviceWorker.ready
    // Never over another copy, since the worker may have saved a newer answer by now.
    if (await caches.match(savedAt())) return
    const cache = await caches.open(CACHE)
    await cache.put(savedAt(), response)
  } catch {
    // Storage is full or off. The app works the same, it just opens slower next time.
  }
}

/** Where the saved copy is kept: the data's address without its query string. */
function savedAt() {
  const url = new URL(DATA_URL, window.location.href)
  return url.origin + url.pathname
}

/** The copy saved on the last successful load, or null. */
async function readCached() {
  try {
    if (!('caches' in window)) return null
    const response = await caches.match(savedAt())
    const data = response ? await response.json() : null
    return data?.generatedAt || isSealed(data) ? data : null
  } catch {
    return null
  }
}

function loadError(kind, status) {
  const error = new Error(kind)
  error.kind = kind
  error.status = status
  return error
}
