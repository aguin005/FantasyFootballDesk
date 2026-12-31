import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// Narrow screens: nothing is pushed past the edge, and nothing shrinks that should not.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  for (const league of data.leagues) {
    for (const { roster } of [league, ...league.teams]) {
      for (const player of roster) if (player.name === 'Garrett Wilson') Object.assign(player, { name: 'Maximilian Longname-Sample', injuryStatus: 'QUESTIONABLE' })
    }
  }
  const last = data.leagues.at(-1)
  for (const id of ['a', 'b', 'c']) data.leagues.push({ ...last, id: `espn:${id}`, name: `Sample league ${id}` })
  const { context, page } = await open(browser, data, { errors })
  await page.setViewportSize({ width: 375, height: 667 })

  // The points at the end of a trade row stay on the screen beside a long name.
  await page.keyboard.press('5')
  const row = page.locator('.trade-side:not([hidden]) .row', { hasText: 'Longname' })
  assert.ok((await row.evaluate((node) => node.getBoundingClientRect().right)) <= 375, 'the trade list fits')

  // The photo at the top of a player's sheet is the large one here too.
  await page.keyboard.press('2')
  await page.locator('main .row').first().click()
  await page.locator('.sheet-layer.is-open').waitFor()
  assert.equal(await page.locator('.player-head .avatar').evaluate((node) => node.offsetWidth), 76)
  await page.keyboard.press('Escape')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })

  // The app opens with the league you left it on in view.
  await page.locator('.league-chip').last().click()
  await page.reload()
  const chip = page.locator('.league-chip.is-active')
  await chip.waitFor()
  const box = await chip.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 375, 'the chosen league is in view')

  await context.close()
  assert.deepEqual(errors, [])
}
