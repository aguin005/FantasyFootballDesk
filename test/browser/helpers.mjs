import { spawn, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runRefresh } from '../helpers/pipeline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.join(here, '..', '..')
export const PORT = 4173
export const URL = `http://localhost:${PORT}/`
// The mocked refresh's clock: Tuesday of week 9.
export const NOW = '2026-11-03T16:00:00Z'

/**
 * Playwright, from this project if it is installed here, or else from the
 * global modules, which is where a machine with a shared copy keeps it.
 */
export function playwright() {
  try {
    return createRequire(import.meta.url)('playwright')
  } catch {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim()
    return createRequire(path.join(root, 'noop.js'))('playwright')
  }
}

/** The built app, served by vite preview until stop is called. */
export async function serve() {
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore'
  })
  for (let tries = 0; tries < 100; tries++) {
    try {
      await fetch(URL)
      return () => server.kill()
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  server.kill()
  throw new Error('vite preview did not start')
}

let fixture = null
/** The mocked refresh's dashboard, run once and shared. */
export function dashboard() {
  fixture ||= runRefresh({ now: NOW })
  if (fixture.status !== 0) throw new Error(fixture.log)
  return structuredClone(fixture.data)
}

const sealed = new Map()
/** The same dashboard as the refresh publishes it locked with pin: the sealed file and its stamp. */
export function sealedDashboard(pin) {
  if (!sealed.has(pin)) {
    // Without a repository name, or it looks for a published copy that is not there,
    // and every suite waits while it tries again.
    const run = runRefresh({ now: NOW, env: { SITE_PIN: pin } })
    if (run.status !== 0) throw new Error(run.log)
    sealed.set(pin, run)
  }
  const run = sealed.get(pin)
  return { data: structuredClone(run.data), stamp: run.stamp }
}

/**
 * A phone sized page on the app, with the dashboard served from data and every
 * outside host blocked, so nothing depends on the network. Page errors and
 * console errors collect in errors.
 */
export async function open(
  browser,
  data,
  { at = NOW, scheme = 'dark', device = 'iPhone 14 Pro', reducedMotion = 'no-preference', errors = [], stamp, ready = '.large-title' } = {}
) {
  const { devices } = playwright()
  const context = await browser.newContext({ ...devices[device], serviceWorkers: 'block', timezoneId: 'America/New_York', colorScheme: scheme, reducedMotion })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(`console: ${message.text()}`)
  })
  await page.clock.setFixedTime(new Date(at))
  await page.route('**/data/dashboard.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }))
  await page.route('**/data/stamp.json*', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(stamp || { generatedAt: data.generatedAt }) })
  )
  await page.route(/espncdn|sleepercdn|api\.sleeper\.app/, (route) => route.abort())
  await page.goto(URL)
  await page.locator(ready).waitFor()
  return { context, page }
}

/** Text with its whitespace folded, the way it reads. */
export async function text(locator) {
  return (await locator.innerText()).replace(/\s+/g, ' ').trim()
}
