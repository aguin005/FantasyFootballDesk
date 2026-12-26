import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { NOW, ROOT, playwright } from './helpers.mjs'

const DIST = path.join(ROOT, 'dist')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json' }
export const DATA = '/data/dashboard.json'

/**
 * A phone with the service worker on, which the other suites block, and a host of
 * its own for the built app. The host sends site.data. site.etag names that data
 * for a host that answers 304 when the phone already has it, and site.hold picks
 * answers, by path and body, that wait until it lets them go.
 */
export async function phone(browser, data) {
  const site = { data, etag: null, stamp: null, missing: [], hold: () => false, log: [] }
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    const asked = request.headers['if-none-match']
    // The answer is the one from when it was asked, however long it is held.
    let body = null
    const headers = { 'content-type': TYPES[path.extname(pathname) || '.html'] || 'application/octet-stream', 'cache-control': 'max-age=600' }
    if (pathname === DATA) {
      body = JSON.stringify(site.data)
      if (site.etag) headers.etag = site.etag
    } else if (pathname === '/data/stamp.json') {
      body = JSON.stringify({ generatedAt: site.stamp || site.data.generatedAt })
    } else if (!site.missing.includes(pathname)) {
      const file = path.join(DIST, pathname === '/' ? 'index.html' : pathname)
      if (fs.existsSync(file)) body = fs.readFileSync(file)
    }
    let status = body === null ? 404 : 200
    if (asked && asked === headers.etag) status = 304
    site.log.push({ pathname, asked, status })
    while (site.hold(pathname, body) && !response.destroyed) await new Promise((resolve) => setTimeout(resolve, 20))
    response.writeHead(status, headers)
    response.end(status === 304 ? undefined : body)
  })
  await new Promise((resolve) => server.listen(0, 'localhost', resolve))
  const url = `http://localhost:${server.address().port}/`

  const { devices } = playwright()
  const context = await browser.newContext({ ...devices['iPhone 14 Pro'], timezoneId: 'America/New_York', colorScheme: 'dark' })
  await context.route(/espncdn|sleepercdn|api\.sleeper\.app/, (route) => route.abort())
  return {
    site,
    context,
    url,
    /** The app in a new tab. */
    async open(ready = '.large-title') {
      const page = await context.newPage()
      await page.clock.setFixedTime(new Date(NOW))
      await page.goto(url, { waitUntil: 'commit' })
      if (ready) await page.locator(ready).first().waitFor({ timeout: 10000 })
      return page
    },
    async close() {
      await context.close()
      server.closeAllConnections()
      server.close()
    }
  }
}

/** The text of the copy of the data saved on the phone, or null. */
export function savedData(page) {
  return page.evaluate(async (path) => (await (await caches.match(new URL(path, location.href).href))?.text()) ?? null, DATA)
}

/** Waits for an async check to come true. */
export async function until(check, what) {
  for (let tries = 0; tries < 100; tries++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`gave up waiting for ${what}`)
}
