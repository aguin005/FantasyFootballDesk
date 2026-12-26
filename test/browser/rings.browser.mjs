import assert from 'node:assert/strict'
import { dashboard, open, sealedDashboard } from './helpers.mjs'

/** Animation frames asked for, and redraws of the rings, over a moment. */
function activity(page, ms = 600) {
  return page.evaluate(async (ms) => {
    const native = window.requestAnimationFrame
    let frames = 0
    let draws = 0
    window.requestAnimationFrame = (callback) => {
      frames++
      return native(callback)
    }
    const observer = new MutationObserver((records) => (draws += records.length))
    observer.observe(document.querySelector('.contours path'), { attributeFilter: ['d'] })
    await new Promise((resolve) => setTimeout(resolve, ms))
    window.requestAnimationFrame = native
    observer.disconnect()
    return { frames, draws }
  }, ms)
}

const setHidden = (page, hidden) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)

// The contour rings ripple at rest, and while nobody can see them the loop
// behind them stops altogether instead of waking up every frame to do nothing.
export default async function run(browser) {
  const errors = []
  const moving = async (page, when) => assert.ok((await activity(page)).draws > 3, `the rings move ${when}`)
  const stopped = async (page, when) => {
    await page.waitForTimeout(700)
    assert.deepEqual(await activity(page), { frames: 0, draws: 0 }, `nothing runs ${when}`)
  }
  // Waits for a quiet moment however long the machine takes to reach one.
  const stops = async (page, when) => {
    let seen
    for (let tries = 0; tries < 15; tries++) {
      seen = await activity(page)
      if (!seen.frames && !seen.draws) return
    }
    assert.fail(`the loop stops ${when}, not ${JSON.stringify(seen)}`)
  }

  const { context, page } = await open(browser, dashboard(), { errors })
  await moving(page, 'at rest')

  await page.locator('.schedule-tab').click()
  await page.getByRole('dialog').waitFor()
  await stopped(page, 'behind a sheet')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(650)
  await moving(page, 'once the sheet closes')

  // The mask has faded the rings out 424 px down the page, so the loop ends there too.
  await page.evaluate(() => scrollTo(0, 400))
  await moving(page, 'while their last rows are on screen')
  await page.evaluate(() => scrollTo(0, 430))
  await stops(page, 'once their last visible row has scrolled away')

  await page.evaluate(() => scrollTo(0, 1400))
  await stopped(page, 'while the rings are scrolled away')
  await page.evaluate(() => scrollTo(0, 0))
  await moving(page, 'back at the top')

  await setHidden(page, true)
  await stopped(page, 'while the page is hidden')
  await setHidden(page, false)
  await moving(page, 'when the page is back')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await stopped(page, 'once the device asks for less motion')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await moving(page, 'when motion is allowed again')
  await context.close()

  const { data, stamp } = sealedDashboard('482913')
  const pin = await open(browser, data, { errors, stamp, ready: '.pin' })
  await moving(pin.page, 'on the PIN screen')
  await setHidden(pin.page, true)
  await stopped(pin.page, 'on a hidden PIN screen')
  await pin.context.close()

  const still = await open(browser, dashboard(), { errors, reducedMotion: 'reduce' })
  await stopped(still.page, 'on a device set to less motion')
  await still.context.close()
  assert.deepEqual(errors, [])
}
