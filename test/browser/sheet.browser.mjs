import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// While a sheet slides away, the page behind it works again, except right where the
// finger was, so the second tap of a double tap on Close presses nothing.
export default async function run(browser) {
  const errors = []
  const { context, page } = await open(browser, dashboard(), { errors })
  await page.getByRole('navigation').getByText('Lineup').tap()
  const row = page.locator('main button.row')
  await row.filter({ hasText: 'Aubrey' }).tap()
  await page.locator('.sheet-layer.is-open').waitFor()
  await page.waitForFunction(() => document.querySelector('.sheet').getAnimations().length === 0)

  // Read inside the page, in the first frame of the way out, so a slow machine changes nothing.
  await page.evaluate(() => {
    const spot = (node) => {
      const box = node.getBoundingClientRect()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }
    const button = ([x, y]) => document.elementFromPoint(x, y)?.closest(':is(main, header, nav) button')?.textContent ?? null
    const close = spot(document.querySelector('.sheet-close'))
    const rows = [...document.querySelectorAll('main button.row')].filter((node) => {
      const [, y] = spot(node)
      return y > 80 && y < innerHeight - 90 && Math.abs(y - close[1]) > 90
    })
    window.closing = new Promise((resolve) => {
      new MutationObserver((_, observer) => {
        if (document.querySelector('.sheet-layer.is-open')) return
        observer.disconnect()
        requestAnimationFrame(() =>
          resolve({ finger: button(close), other: button(spot(rows[0])), expected: rows[0].textContent, locked: document.body.classList.contains('is-locked') })
        )
      }).observe(document.querySelector('.sheet-layer'), { attributes: true, attributeFilter: ['class'] })
    })
  })
  await page.locator('.sheet-close').tap()
  const seen = await page.evaluate(() => window.closing)
  assert.equal(seen.finger, null, 'a second tap on Close hits nothing')
  assert.equal(seen.other, seen.expected, 'any other row takes taps at once')
  assert.equal(seen.locked, false, 'the page scrolls at once')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })

  // Another sheet opened while the first one leaves keeps the page behind it locked.
  await page.getByRole('navigation').getByText('Today').tap()
  await page.locator('.matchup').tap()
  await page.locator('.sheet-layer.is-open').waitFor()
  await page.evaluate(() => {
    document.querySelector('.sheet-close').click()
    document.querySelector('.playoff').click()
  })
  await page.locator('.sheet-layer.is-open').getByText('Standings').first().waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.sheet-layer').length === 1)
  assert.equal(await page.evaluate(() => document.body.classList.contains('is-locked')), true, 'the page stays locked behind the second sheet')

  assert.deepEqual(errors, [])
  await context.close()
}
