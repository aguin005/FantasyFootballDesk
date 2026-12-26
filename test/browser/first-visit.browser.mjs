import assert from 'node:assert/strict'
import { dashboard, sealedDashboard } from './helpers.mjs'
import { DATA, phone, savedData, until } from './host.mjs'

const PIN = '482913'

// One visit saves the data for the next launch, though it was asked for before the
// service worker was running. Whether the worker sees that answer is a race, so
// each order is played out by holding one of the two back.
export default async function run(browser) {
  const data = dashboard()
  const newer = { ...data, week: 10, generatedAt: '2026-11-03T16:30:00Z' }

  async function scenario(name, published, steps) {
    const device = await phone(browser, published)
    try {
      await steps(device)
    } catch (error) {
      error.message = `${name}: ${error.message}`
      throw error
    } finally {
      await device.close()
    }
  }
  const controlled = (page) => until(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the worker to take over')
  const saved = (page) => until(() => savedData(page), 'the data to be saved')

  await scenario('data before the worker', data, async ({ site, open }) => {
    site.hold = (pathname) => pathname === '/sw.js'
    const first = await open()
    assert.equal(await savedData(first), null)
    site.hold = () => false
    await saved(first)
    assert.ok((await savedData(first)) === JSON.stringify(data))
    await first.close()

    // No answer for the data at all, so only the saved copy can fill the screen.
    site.hold = (pathname) => pathname === DATA
    await open()
  })

  await scenario('data after the worker took over', data, async ({ site, open }) => {
    site.hold = (pathname) => pathname === DATA
    const first = await open(null)
    await controlled(first)
    site.hold = () => false
    await saved(first)
    assert.equal(site.log.filter(({ pathname }) => pathname === DATA).length, 1, 'without a second download')
  })

  await scenario('a newer copy saved meanwhile', data, async ({ site, open }) => {
    // The worker waits until the first tab has asked, so that request never goes through it.
    site.hold = (pathname, body) => pathname === '/sw.js' || body === JSON.stringify(data)
    const slow = await open(null)
    await until(() => site.log.some(({ pathname }) => pathname === DATA), 'the first tab to ask')
    site.hold = (pathname, body) => body === JSON.stringify(data)
    await controlled(slow)
    // A second tab gets the newer data through the worker, which saves it.
    site.data = newer
    await saved(await open())
    site.hold = () => false
    await slow.locator('.large-title').waitFor()
    await slow.waitForTimeout(300)
    assert.ok((await savedData(slow)) === JSON.stringify(newer), 'the late, older answer does not replace it')
  })

  await scenario('no worker', data, async ({ site, open }) => {
    site.missing = ['/sw.js']
    const page = await open()
    await page.waitForTimeout(500)
    assert.deepEqual(await page.evaluate(() => caches.keys()), [], 'nothing is saved that no worker would keep up to date')
  })

  for (const [what, breakIt] of [
    [
      'a full disk',
      async (page, url) => {
        // The limit goes when the page that set it closes, so it gets one of its own.
        const session = await page.context().newCDPSession(page)
        await session.send('Storage.overrideQuotaForOrigin', { origin: new URL(url).origin, quotaSize: 1 })
      }
    ],
    [
      'storage turned off',
      (page) =>
        page.context().addInitScript(() => {
          const refuse = () => Promise.reject(new DOMException('off', 'SecurityError'))
          if (window.caches) CacheStorage.prototype.open = CacheStorage.prototype.match = refuse
        })
    ]
  ]) {
    await scenario(what, data, async ({ context, open, url }) => {
      await breakIt(await context.newPage(), url)
      const errors = []
      context.on('weberror', (error) => errors.push(String(error.error())))
      const page = await open()
      await controlled(page)
      await page.waitForTimeout(500)
      assert.equal(await page.locator('.large-title').count(), 1)
      assert.deepEqual(errors, [])
    })
  }

  const locked = sealedDashboard(PIN)
  await scenario('locked with a PIN', locked.data, async ({ site, open }) => {
    site.stamp = locked.stamp.generatedAt
    const first = await open('.pin')
    for (const digit of PIN) await first.getByRole('button', { name: digit, exact: true }).click()
    await first.locator('.large-title').waitFor()
    await saved(first)
    assert.ok((await savedData(first)) === JSON.stringify(locked.data), 'saved as it was published, still sealed')
    await first.close()
    site.hold = (pathname) => pathname === DATA
    await open()
  })
}
