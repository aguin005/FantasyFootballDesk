import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// The playoff odds bar on Today shows, and is filled up to the odds beside it.
export default async function run(browser) {
  const { context, page } = await open(browser, dashboard())
  const bar = page.locator('.playoff .prep-meter')
  const odds = Number((await bar.getAttribute('aria-label')).match(/\d+/)[0])
  const track = await bar.evaluate((el) => ({ height: el.offsetHeight, filled: Math.round((100 * el.firstElementChild.offsetWidth) / el.offsetWidth) }))
  assert.deepEqual(track, { height: 8, filled: odds })
  await context.close()
}
