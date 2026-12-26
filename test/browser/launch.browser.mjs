import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { NOW, ROOT, dashboard, playwright, sealedDashboard } from './helpers.mjs'

const DIST = path.join(ROOT, 'dist')
// The worker with its wait before saving fonts cut short, so the suite need not sit through it.
const WORKER = fs.readFileSync(path.join(ROOT, 'web/public/sw.js'), 'utf8').replace('FONTS_WAIT_MS = 5000', 'FONTS_WAIT_MS = 100')
// The same worker on visits that all end before that wait does.
const SHORT_VISITS = WORKER.replace('FONTS_WAIT_MS = 100', 'FONTS_WAIT_MS = 600000')
const FIRST_WORKER = fs.readFileSync(path.join(ROOT, 'test/browser/first-sw.js'), 'utf8')
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json' }
// The worker's own wait for a page it cannot open at once.
const PAGE_WAIT_MS = 2500

/**
 * The built app as deploy number build: the same files under new hashes, the way
 * vite names a build whose code, styles and font all changed. The script notes its
 * number on the page. before is code to run ahead of the app's, and dataFile the
 * name it reads its data under.
 */
function deploy(build, { before = '', dataFile = 'dashboard.json', worker = WORKER } = {}) {
  const files = new Map()
  const rename = (text) => text.replace(/-[\w-]{8}\.(js|css|woff2)/g, `-build00${build}.$1`)
  for (const entry of fs.readdirSync(DIST, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    let body = fs.readFileSync(file)
    if (/index.*\.(html|js|css)$/.test(entry.name)) body = rename(String(body))
    if (/^index.*\.js$/.test(entry.name)) body = `document.documentElement.dataset.build = ${build};${before}\n${body.replace('dashboard.json', dataFile)}`
    files.set('/' + rename(path.relative(DIST, file)), body)
  }
  files.set('/', files.get('/index.html'))
  files.set('/sw.js', worker)
  return files
}

/** A host for one deploy at a time, over a connection that can stall or drop. */
async function host() {
  const site = { files: null, data: null, dataFile: 'dashboard.json', down: false, stalled: () => false, broken: () => false, requests: [] }
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    site.requests.push(pathname)
    if (site.down || site.broken(pathname)) return request.socket.destroy()
    if (site.stalled(pathname)) return
    let body = site.files.get(pathname)
    if (pathname === `/data/${site.dataFile}`) body = JSON.stringify(site.data)
    if (pathname === '/data/stamp.json') body = JSON.stringify({ generatedAt: site.data.generatedAt })
    response.writeHead(body === undefined ? 404 : 200, {
      'content-type': TYPES[path.extname(pathname) || '.html'] || 'application/octet-stream',
      'cache-control': 'no-cache',
      vary: 'Accept-Encoding'
    })
    response.end(body)
  })
  await new Promise((resolve) => server.listen(0, 'localhost', resolve))
  site.url = `http://localhost:${server.address().port}/`
  site.close = () => {
    server.closeAllConnections()
    server.close()
  }
  return site
}

// Launches of the installed app with its service worker on, which every other
// suite blocks: opening from the saved page, new deploys, and bad connections.
export default async function run(browser) {
  const { devices } = playwright()
  const data = dashboard()
  const assetsOf = (files) => [...files.keys()].filter((name) => name.startsWith('/assets/')).sort()
  const isFont = (name) => name.endsWith('.woff2')

  /** One phone and one host. launch() opens the app the way its icon does. */
  async function scenario(name, first, steps) {
    const site = await host()
    site.files = first
    site.data = data
    const context = await browser.newContext({ ...devices['iPhone 14 Pro'], timezoneId: 'America/New_York', colorScheme: 'dark' })
    await context.route(/espncdn|sleepercdn|api\.sleeper\.app/, (route) => route.abort())
    let page = null
    const phone = {
      site,
      context,
      async launch({ ready = '.large-title' } = {}) {
        await page?.close()
        page = await context.newPage()
        await page.clock.setFixedTime(new Date(NOW))
        const started = Date.now()
        await page.goto(site.url, { waitUntil: 'commit' })
        await page.locator(ready).waitFor({ timeout: 5000 })
        return { page, ms: Date.now() - started, build: await phone.build() }
      },
      build: () => page.evaluate(() => Number(document.documentElement.dataset.build)),
      /** Waits until the page saved for the next launch is this build. */
      async pageSaved(build) {
        await phone.until(async (name) => {
          const html = await (await caches.match('./'))?.text()
          return Boolean(html?.includes(name) && (await caches.match('./?latest')))
        }, `build00${build}.js`)
      },
      /** And until it is whole, with its fonts, which can be saved after the page. */
      async saved(build) {
        await phone.pageSaved(build)
        await phone.until(async (fonts) => (await Promise.all(fonts.map((name) => caches.match(name)))).every(Boolean), assetsOf(site.files).filter(isFont))
      },
      /** Polls an async check in the page, whose answer waitForFunction would not wait for. */
      async until(check, arg) {
        for (let tries = 0; tries < 80; tries++) {
          if (await page.evaluate(check, arg)) return
          await page.waitForTimeout(100)
        }
        throw new Error(`gave up waiting for ${check}`)
      },
      assets: () =>
        page.evaluate(async () => {
          const keys = await (await caches.open('league-desk-v1')).keys()
          return keys.map((key) => new URL(key.url).pathname).filter((name) => name.startsWith('/assets/')).sort()
        })
    }
    try {
      await steps(phone)
    } catch (error) {
      error.message = `${name}: ${error.message}`
      throw error
    } finally {
      await context.close()
      site.close()
    }
  }

  await scenario('stalled and offline launches', deploy(1), async ({ site, launch, saved, assets }) => {
    await launch()
    await saved(1)
    // A new kind of asset the worker does not find by itself would show up here.
    assert.deepEqual(await assets(), assetsOf(site.files), 'one visit saves every asset of the build')
    // The second launch has the worker save the data too.
    await launch()

    site.stalled = () => true
    const stalled = await launch()
    assert.ok(stalled.ms < PAGE_WAIT_MS, `a stalled launch opens without waiting, took ${stalled.ms} ms`)

    site.stalled = () => false
    site.down = true
    assert.equal((await launch()).build, 1, 'opens offline')
  })

  await scenario('visits too short for the fonts', deploy(1, { worker: SHORT_VISITS }), async ({ site, launch, pageSaved, until, assets }) => {
    // The page asks for a font too, and whether the worker sees that is a race.
    site.broken = isFont
    await launch()
    await pageSaved(1)
    assert.deepEqual(await assets(), assetsOf(site.files).filter((name) => !isFont(name)))
    await launch()

    site.stalled = () => true
    const stalled = await launch()
    assert.ok(stalled.ms < PAGE_WAIT_MS, `the next launch opens without waiting, took ${stalled.ms} ms`)
    const faces = await stalled.page.evaluate(() => [...document.fonts].map(({ display, status }) => [display, status]))
    assert.ok(faces.length && faces.every(([display, status]) => display === 'swap' && status !== 'loaded'), 'with its text in the system font meanwhile')
    site.stalled = () => false
    site.down = true
    assert.equal((await launch()).build, 1, 'and offline')
    site.down = false

    // A deploy between two such visits is not saved, so it opens from the network.
    site.files = deploy(2, { worker: SHORT_VISITS })
    assert.equal((await launch()).build, 1)
    await until(async () => !(await caches.match('./?latest')))
    assert.equal((await launch()).build, 2, 'a build that was seen but not saved is not put off again')
    site.down = true
    assert.equal((await launch()).build, 1, 'and the first one still opens offline')
  })

  await scenario('fonts saved on a later visit', deploy(1), async ({ site, launch, pageSaved, saved, until, assets }) => {
    // A build from before, whose files go once the page is saved whole.
    site.broken = isFont
    const { page } = await launch()
    await page.evaluate(async () => (await caches.open('league-desk-v1')).put('/assets/index-build000.js', new Response('old')))
    await pageSaved(1)
    await launch()
    assert.ok((await assets()).includes('/assets/index-build000.js'))
    site.broken = () => false
    // The page is saved and the latest, so only the launch itself can bring the fonts.
    await launch()
    await saved(1)
    await until(async () => !(await caches.match('/assets/index-build000.js')))
    assert.deepEqual(await assets(), assetsOf(site.files))
  })

  await scenario('new deploys', deploy(1), async ({ site, launch, saved, until, assets, build }) => {
    await launch()
    await saved(1)
    site.files = deploy(2)
    assert.equal((await launch()).build, 1, 'the launch after a deploy opens the saved build')
    await saved(2)
    assert.equal((await launch()).build, 2, 'and the one after that the new build')

    // Two deploys since the last visit, and a dropped connection afterwards.
    site.files = deploy(4)
    assert.equal((await launch()).build, 2)
    await saved(4)
    // Another copy of the app at another address on this host shares the cache.
    const neighbour = '/other-copy/assets/index-build001.js'
    await until(async (name) => {
      await (await caches.open('league-desk-v1')).put(name, new Response('kept'))
      return true
    }, neighbour)
    site.down = true
    await launch()
    assert.equal(await build(), 4, 'the new build opens offline')
    site.down = false
    await launch()
    await until(async () => (await (await caches.open('league-desk-v1')).keys()).filter((key) => new URL(key.url).pathname.startsWith('/assets/')).length === 5)
    assert.deepEqual(await assets(), assetsOf(site.files), 'the older builds are gone')
    await until(async (name) => Boolean(await caches.match(name)), neighbour)

    // Fresh data still comes from the network on a launch from the saved page.
    site.data = { ...data, week: 10 }
    const fresh = await launch()
    await fresh.page.getByText('Week 10').first().waitFor()

    site.files = deploy(5)
    await fresh.page.reload()
    await fresh.page.locator('.large-title').waitFor()
    assert.equal(await build(), 5, 'reloading by hand gets the newest build')
  })

  for (const [what, broken] of [
    ['script', /build002\.js$/],
    ['font', /latin-wght.*build002\.woff2$/]
  ]) {
    await scenario(`a deploy whose ${what} does not arrive`, deploy(1), async ({ site, launch, saved, until, build }) => {
      await launch()
      await saved(1)
      await launch()
      site.files = deploy(2)
      site.broken = (pathname) => broken.test(pathname)
      const { page } = await launch()
      await until(async () => !(await caches.match('./?latest')))
      await page.waitForTimeout(300)
      site.down = true
      assert.equal((await launch()).build, 1, 'the build before it still opens offline')
      site.down = false
      site.broken = () => false
      await launch()
      assert.equal(await build(), 2, 'a build that was seen but not saved is not put off again')
      await saved(2)
    })
  }

  await scenario('a full disk', deploy(1), async ({ site, context, launch, saved, until }) => {
    await launch()
    await saved(1)
    await launch()
    // From a page of its own, since the limit goes when the page that set it closes.
    const session = await context.newCDPSession(await context.newPage())
    await session.send('Storage.overrideQuotaForOrigin', { origin: new URL(site.url).origin, quotaSize: 1 })
    site.files = deploy(2)
    assert.equal((await launch()).build, 1)
    await until(async () => !(await caches.match('./?latest')))
    assert.equal((await launch()).build, 2, 'a build that cannot be saved opens from the network')
    site.down = true
    assert.equal((await launch()).build, 1, 'and the last one saved opens offline')
  })

  await scenario('coming back to the app', deploy(1), async ({ site, launch, saved, build }) => {
    await launch()
    await saved(1)
    site.files = deploy(2)
    const { page } = await launch()
    await saved(2)
    let loads = 0
    page.on('load', () => loads++)
    let clock = Date.parse(NOW)
    const away = async (minutes) => {
      const show = (state) =>
        page.evaluate((value) => {
          Object.defineProperty(document, 'visibilityState', { value, configurable: true })
          document.dispatchEvent(new Event('visibilitychange'))
        }, state)
      await show('hidden')
      clock += minutes * 60 * 1000
      await page.clock.setFixedTime(new Date(clock))
      await show('visible')
      await page.waitForTimeout(500)
    }
    await away(1)
    assert.equal(await build(), 1, 'a short trip away changes nothing')
    // The new build is saved, so moving to it does not need the network.
    site.stalled = () => true
    await away(6)
    await page.locator('.large-title').waitFor()
    assert.equal(await build(), 2, 'a longer one brings the new build')
    await away(6)
    assert.equal(loads, 1, 'and only once')
  })

  // The new build knows where the leagues went. The old one crashes on them.
  const moved = { ...data, leagues: 1, moved: data.leagues }
  const reads = `const json = Response.prototype.json;Response.prototype.json = async function () {
    const value = await json.call(this); if (value?.moved) value.leagues = value.moved; return value };`
  await scenario('an old build that cannot read newer data', deploy(1), async ({ site, launch, saved, build }) => {
    await launch()
    await saved(1)
    await launch()
    site.files = deploy(2, { before: reads })
    site.data = moved
    await launch({ ready: 'html[data-build="2"] .large-title' })
    assert.equal(await build(), 2)
  })
  await scenario('a crash no build cures', deploy(1), async ({ site, launch }) => {
    site.data = moved
    // The reload replaces the document under the check, so only its requests are read.
    await launch().catch(() => {})
    assert.equal(site.requests.filter((name) => name === '/data/dashboard.json').length, 2, 'reloads once and stops')
  })

  // The data moved to a new name because build 1 could not read it. Build 1 never
  // sees it: it keeps its last copy, and goes for the new build once.
  const pin = '482913'
  for (const [what, file] of [
    ['open', data],
    ['locked', sealedDashboard(pin).data]
  ]) {
    await scenario(`a renamed data file, ${what}`, deploy(1), async ({ site, launch, saved, until, build }) => {
      site.data = file
      if (file === data) await launch()
      else {
        const { page } = await launch({ ready: '.pin' })
        await page.keyboard.type(pin)
        await page.locator('.large-title').waitFor()
      }
      await saved(1)
      const second = await launch()
      await second.page.waitForLoadState('networkidle')

      // The data arrives before the new page does.
      site.dataFile = 'dashboard-2.json'
      const loads = () => site.requests.filter((name) => name === '/data/dashboard.json').length
      const before = loads()
      // The reload can replace the page while launch reads it.
      await launch().catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 1500))
      assert.equal(await build(), 1, 'opens on its last copy')
      assert.equal(loads() - before, 2, 'looks for the new build once and stops')
      await until(() => Boolean(document.querySelector('.large-title')))
      site.down = true
      assert.equal((await launch()).build, 1, 'and offline too')
      site.down = false
    })
    await scenario(`a renamed data file with its build, ${what}`, deploy(1), async ({ site, launch, saved }) => {
      site.data = file
      const { page } = await launch({ ready: file === data ? '.large-title' : '.pin' })
      if (file !== data) await page.keyboard.type(pin)
      await page.locator('.large-title').waitFor()
      await saved(1)
      await (await launch()).page.waitForLoadState('networkidle')
      site.dataFile = 'dashboard-2.json'
      site.files = deploy(2, { dataFile: 'dashboard-2.json' })
      await launch({ ready: 'html[data-build="2"] .large-title' })
      assert.ok(site.requests.includes('/data/dashboard-2.json'), 'on data only it reads')
    })
  }

  // Phones that have the app today run its first worker, with its cache.
  await scenario('upgrade from the first worker', deploy(1, { worker: FIRST_WORKER }), async ({ site, launch, saved, assets }) => {
    await launch()
    await launch()
    await launch()
    site.files = deploy(2)
    assert.equal((await launch()).build, 2, 'the first launch is still network first')
    await saved(2)
    site.stalled = () => true
    const stalled = await launch()
    assert.equal(stalled.build, 2)
    assert.ok(stalled.ms < PAGE_WAIT_MS, `the next one opens without waiting, took ${stalled.ms} ms`)
    site.stalled = () => false
    await launch()
    await saved(2)
    site.down = true
    assert.equal((await launch()).build, 2)
    assert.ok((await assets()).length >= 5)
  })

  // The first worker could save a page without its assets. That copy is not trusted.
  await scenario('upgrade with half a build saved', deploy(1, { worker: FIRST_WORKER }), async ({ site, launch, saved }) => {
    await launch()
    const { page } = await launch()
    await page.evaluate(async () => {
      const cache = await caches.open('league-desk-v1')
      for (const { url } of await cache.keys()) if (url.endsWith('.js')) await cache.delete(url)
      await cache.put('./?latest', new Response())
    })
    site.files = deploy(2)
    assert.equal((await launch()).build, 2)
    await saved(2)
    site.down = true
    assert.equal((await launch()).build, 2)
  })
}
