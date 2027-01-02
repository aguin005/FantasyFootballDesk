import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// The phone's back button closes the open sheet and stays in the app.
export default async function run(browser) {
  const errors = []
  const { context, page } = await open(browser, dashboard(), { errors })
  const isOpen = () => page.locator('.sheet-layer.is-open').waitFor()
  const closed = () => page.locator('.sheet-layer').waitFor({ state: 'detached' })
  const marked = (yes) => page.waitForFunction((yes) => Boolean(history.state?.sheet) === yes, yes)
  const start = page.url()

  for (const [key, opener] of [
    ['1', '.is-front .matchup'],
    ['1', '.playoff'],
    ['1', '.schedule-tab'],
    ['2', 'main button.row']
  ]) {
    await page.keyboard.press(key)
    await page.locator(opener).first().tap()
    await isOpen()
    await marked(true)
    await page.goBack()
    await closed()
    assert.equal(page.url(), start, `${opener}: still in the app`)
    // Closed by its button, it leaves nothing behind for back to step over.
    await page.locator(opener).first().tap()
    await isOpen()
    await marked(true)
    await page.locator('.sheet-close').tap()
    await closed()
    await marked(false)
  }

  // One sheet right after another, which had better not close the second.
  await page.keyboard.press('1')
  await page.locator('.is-front .matchup').tap()
  await isOpen()
  await marked(true)
  await page.evaluate(() => {
    document.querySelector('.sheet-close').click()
    document.querySelector('.playoff').click()
  })
  await page.locator('.sheet-layer.is-open').getByText('Standings').first().waitFor()
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.sheet-layer.is-open').count(), 1, 'the second sheet stays')
  await marked(true)
  await page.goBack()
  await closed()

  // Forward has no sheet to go to, so it changes nothing.
  await page.goForward().catch(() => {})
  await marked(false)
  assert.equal(await page.locator('.sheet-layer').count(), 0)

  // A reload with a sheet open starts without it, and back works as before.
  await page.locator('.is-front .matchup').tap()
  await isOpen()
  await marked(true)
  await page.reload()
  await page.locator('.large-title').waitFor()
  await marked(false)
  assert.equal(await page.locator('.sheet-layer').count(), 0)
  await page.locator('.is-front .matchup').tap()
  await isOpen()
  await marked(true)
  await page.goBack()
  await closed()
  assert.equal(page.url(), start)

  await context.close()
  assert.deepEqual(errors, [])
}
