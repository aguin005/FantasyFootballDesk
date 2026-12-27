import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// Every tab and sheet renders in the contour theme, with no errors.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })

  const style = await page.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    title: getComputedStyle(document.querySelector('.large-title')).fontFamily,
    scheme: getComputedStyle(document.documentElement).colorScheme
  }))
  assert.equal(style.background, 'rgb(7, 6, 11)')
  assert.match(style.title, /Bricolage Grotesque/)
  assert.equal(style.scheme, 'dark')
  // The title shows a moment before its own font is in, so this waits for the font.
  await page.waitForFunction(() => [...document.fonts].some((face) => /Bricolage Grotesque/.test(face.family) && face.status === 'loaded'))
  assert.equal(await page.locator('.grain').count(), 1)
  assert.ok((await page.locator('.ambient-rings path').count()) > 10, 'contour rings behind the title')

  assert.equal(await page.locator('.wrapped-card, .wrapped').count(), 0, 'Wrapped is gone')
  for (const [key, title] of [['2', 'Lineup'], ['3', 'News'], ['4', 'Waivers'], ['5', 'Trade']]) {
    await page.keyboard.press(key)
    await page.locator('.large-title', { hasText: title }).waitFor()
  }
  await page.keyboard.press('2')
  for (const segment of await page.locator('.seg .seg-item').all()) await segment.click()

  // Sheets: a player, the head to head, the standings, the NFL schedule.
  await page.keyboard.press('1')
  const sheets = [
    [() => page.locator('.matchup-card, .card.matchup, [class*="matchup"]').first().click(), /matchup/i],
    [() => page.locator('#today-playoffs').locator('xpath=ancestor::section[1]').locator('.playoff').click(), /Standings/],
    [() => page.locator('.schedule-tab').click(), /NFL schedule/]
  ]
  for (const [opener, title] of sheets) {
    await opener()
    const sheet = page.getByRole('dialog')
    await sheet.waitFor()
    assert.match(await text(sheet.locator('.sheet-title').first()), title)
    assert.notEqual(await page.locator('main.page').getAttribute('inert'), null, 'the page is inert behind a sheet')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(650)
  }
  await page.keyboard.press('2')
  await page.locator('.seg .seg-item', { hasText: 'Roster' }).click()
  await page.locator('.list .row').first().click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(650)

  await context.close()

  // A phone set to light mode gets the same dark app, and the logos drawn for it.
  {
    const light = await open(browser, data, { errors, scheme: 'light' })
    assert.equal(await light.page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(7, 6, 11)')
    // Logo files are blocked in tests, so allow them through to see which one is asked for.
    const asked = []
    await light.page.route(/espncdn/, (route) => {
      asked.push(route.request().url())
      return route.fulfill({ status: 404 })
    })
    await light.page.locator('.schedule-tab').click()
    await light.page.getByRole('dialog').waitFor()
    await light.page.waitForTimeout(500)
    assert.ok(asked.some((url) => url.includes('/500-dark/')), 'the dark background logo first')
    assert.ok(asked.every((url) => !url.includes('/500/') || asked.includes(url.replace('/500/', '/500-dark/'))), 'the standard logo only after the dark one fails')
    await light.context.close()
  }

  assert.deepEqual(errors, [])
}
