import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// Newer data arriving while you are in the middle of something.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })
  /** Publishes the data with a change, and waits for the app to load it. */
  const publish = async (change) => {
    change(data)
    const loaded = page.waitForResponse('**/data/dashboard.json*')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await loaded
  }

  // A pick who leaves the roster leaves the trade too.
  await page.keyboard.press('5')
  await page.locator('.trade-side:not([hidden]) .row', { hasText: 'Josh Allen' }).click()
  assert.match(await text(page.locator('.dock')), /^Give 380 Get 0/)
  await publish(({ leagues }) => {
    for (const league of leagues) for (const side of [league, ...league.teams]) side.roster = side.roster.filter((player) => player.name !== 'Josh Allen')
  })
  await page.locator('.dock-hint').waitFor()
  assert.equal(await page.locator('.trade-seg .seg-count').count(), 0)

  // A week without a matchup or standings closes their sheets, which had gone blank.
  for (const [opener, title, without] of [
    ['.is-front .matchup', 'Week 9 matchup', (league) => (league.matchup = null)],
    ['.playoff', 'Standings', (league) => (league.playoffs = null)]
  ]) {
    await page.keyboard.press('1')
    await page.locator(opener).click()
    await page.locator('.sheet-layer.is-open .sheet-title', { hasText: title }).waitFor()
    await publish(({ leagues }) => leagues.forEach(without))
    await page.locator('.sheet-layer:not(.is-open)').waitFor()
    assert.equal(await text(page.locator('.sheet-title')), title, 'its content stays while it slides away')
    await page.locator('.sheet-layer').waitFor({ state: 'detached' })
    assert.equal(await page.locator('main.page').getAttribute('inert'), null)
  }

  await context.close()
  assert.deepEqual(errors, [])
}
