import assert from 'node:assert/strict'
import { waves } from '../../web/src/lib/contours.js'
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

// Keeps the outermost ring's points at every redraw, in page.trail.
const record = (page) =>
  page.evaluate(() => {
    window.trail = []
    const ring = document.querySelector('.contours path:last-child')
    const note = () => trail.push({ at: performance.now(), points: ring.getAttribute('d').match(/-?[\d.]+/g).map(Number) })
    note()
    new MutationObserver(note).observe(ring, { attributeFilter: ['d'] })
  })
const trail = (page) => page.evaluate(() => window.trail)
/** How far the point that moved most went between two redraws. */
const moved = (a, b) => Math.max(...a.points.map((point, index) => Math.abs(point - b.points[index])))

// Longer than the rings take to settle, and than the minute between checks for new data.
const LEFT_ALONE = 61 * 1000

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

  await settling(browser, errors, { moving, stops })

  const { data, stamp } = sealedDashboard('482913')
  const pin = await open(browser, data, { errors, stamp, ready: '.pin' })
  await moving(pin.page, 'on the PIN screen')
  await setHidden(pin.page, true)
  await stopped(pin.page, 'on a hidden PIN screen')
  await setHidden(pin.page, false)
  await pin.page.clock.fastForward(LEFT_ALONE)
  await stops(pin.page, 'on a PIN screen left alone')
  await pin.page.keyboard.press('1')
  await moving(pin.page, 'once a digit goes in')
  await pin.context.close()

  const still = await open(browser, dashboard(), { errors, reducedMotion: 'reduce' })
  await stopped(still.page, 'on a device set to less motion')
  await still.context.close()
  assert.deepEqual(errors, [])
}

// Left alone for 30 seconds the rings ease to a stop, and they start again on the
// next sign of life. The page's clock is moved on instead of waiting that long.
async function settling(browser, errors, { moving, stops }) {
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })
  const settle = async (when) => {
    await page.clock.fastForward(LEFT_ALONE)
    // The two seconds they take to slow down, played quickly.
    await page.clock.runFor(2500)
    await stops(page, when)
  }
  await record(page)
  await moving(page, 'before they settle')
  // How far five redraws go at full speed, to hold the first and last ones against.
  const far = (shapes) => moved(shapes[0], shapes.at(-1))
  const full = far((await trail(page)).slice(-5))

  await settle('once the app is left alone')
  const settled = await trail(page)
  const left = settled.findIndex(({ at }, index) => index && at - settled[index - 1].at > 30 * 1000)
  assert.ok(settled.at(-1).at - settled[left].at > 1500, 'the rings slow down over about two seconds')
  assert.ok(far(settled.slice(-5)) < full / 2, 'the rings have slowed before they stop')

  for (const [what, use] of [
    ['a touch', () => page.touchscreen.tap(200, 5)],
    ['a scroll', () => page.evaluate(() => scrollTo(0, 60))],
    ['a key press', () => page.keyboard.press('Shift')],
    ['a pointer movement', () => page.mouse.move(200, 8)]
  ]) {
    const from = (await trail(page)).length - 1
    await use()
    await moving(page, `after ${what}`)
    assert.ok(far((await trail(page)).slice(from, from + 6)) < full / 2, `the rings ease back in after ${what}`)
    await settle(`again after ${what}`)
  }

  // Being covered ends with the rings moving for another 30 seconds, however long it lasted.
  const awake = async (when) => {
    await page.clock.runFor(5000)
    await moving(page, when)
  }
  await page.locator('.schedule-tab').click()
  await page.getByRole('dialog').waitFor()
  await settle('behind a sheet')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await awake('once a sheet open for a minute closes')
  await setHidden(page, true)
  await settle('while the app is away')
  await setHidden(page, false)
  await awake('when the app is back after a minute')
  await settle('after coming back')

  // No redraw may move a point further than the ripple can in a tenth of a second.
  const [league] = data.leagues
  const mine = league.teams.find((team) => team.isMine).teamId
  const scores = league.results.filter(({ a, b }) => a === mine || b === mine).map((game) => (game.a === mine ? game.aPoints : game.bPoints))
  const list = waves(scores, league.id)
  const most = 440 * 0.1 * list.reduce((sum, { amp, speed }) => sum + amp * 1.4 * Math.abs(speed), 0)
  const furthest = Math.max(...(await trail(page)).map((shape, index, all) => (index ? moved(all[index - 1], shape) : 0)))
  assert.ok(furthest < most * 1.2, `the rings never jump: ${furthest} against ${most}`)

  // New data, with new scores to reshape the rings, is no sign that anyone is there.
  const newer = structuredClone(data)
  newer.generatedAt = '2026-11-03T16:30:00Z'
  for (const game of newer.leagues[0].results) for (const side of ['aPoints', 'bPoints']) game[side] += game.week % 2 ? 40 : -40
  await page.route('**/data/dashboard.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(newer) }))
  await page.route('**/data/stamp.json*', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ generatedAt: newer.generatedAt }) })
  )
  const redraws = (await trail(page)).length
  await page.clock.fastForward(LEFT_ALONE)
  await page.waitForFunction((count) => window.trail.length > count, redraws, { polling: 100 })
  await stops(page, 'through new data')
  assert.equal((await trail(page)).length, redraws + 1, 'new scores redraw the rings once and leave them settled')
  await context.close()
}
