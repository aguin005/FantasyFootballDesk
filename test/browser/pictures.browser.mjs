import assert from 'node:assert/strict'
import { URL as APP, dashboard, open } from './helpers.mjs'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

// Photos and logos come from ESPN's resizer at the size they are shown. When it
// does not answer, the full files stand in, and after those the initials.
export default async function run(browser) {
  const errors = []
  for (const [what, works] of [
    ['the resizer works', () => true],
    ['only the full files work', (url) => !url.includes('/combiner/')],
    ['nothing works', () => false]
  ]) {
    const { context, page } = await open(browser, dashboard(), { errors })
    const asked = new Set()
    await page.route(/espncdn/, (route) => {
      const url = route.request().url()
      asked.add(url)
      return works(url) ? route.fulfill({ contentType: 'image/png', body: PIXEL }) : route.fulfill({ status: 404 })
    })
    // open() blocks every picture, so what it asked for does not count.
    // It is all over with first, or a busy machine hears about the last of it later.
    await page.waitForLoadState('networkidle')
    await page.goto('about:blank')
    asked.clear()
    await page.goto(APP)
    await page.locator('.large-title').waitFor()
    await page.keyboard.press('2')
    const row = page.locator('.list .row').first()
    if (what === 'nothing works') {
      await row.locator('.avatar-initials').waitFor()
    } else {
      await page.waitForFunction(() => document.querySelector('.list .row .avatar img')?.naturalWidth > 0)
      assert.equal((await row.locator('.avatar img').getAttribute('src')).includes('/combiner/'), what === 'the resizer works', what)
    }
    await page.locator('.schedule-tab').click()
    if (what === 'nothing works') await page.locator('.team-logo.is-text').first().waitFor()
    else await page.waitForFunction(() => document.querySelector('.team-logo img')?.naturalWidth > 0)

    const full = [...asked].filter((url) => !url.includes('/combiner/'))
    if (what === 'the resizer works') assert.deepEqual(full, [], 'no full size file is downloaded')
    else assert.ok(full.length > 0 && full.every((url) => [...asked].some((small) => small.includes(`img=${new URL(url).pathname}&`))), 'the full file only after the small one')
    await context.close()
  }
  assert.deepEqual(errors, [])
}
