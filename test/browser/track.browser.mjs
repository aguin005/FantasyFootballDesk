import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'
import { fingers } from './fingers.mjs'

const CARD = '.is-front .deck-face'
const TRACK = '.is-front .track'

/** What the front card shows, as a person sees it. */
const look = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('.is-front .deck-face')
    const seen = (selector) =>
      [...card.querySelectorAll(selector)]
        .filter((node) => node.checkVisibility({ visibilityProperty: true }) && node.textContent)
        .map((node) => (node.querySelector('.roll-now')?.textContent ?? node.textContent).trim())
    return {
      away: card.classList.contains('is-away'),
      scores: seen('.matchup-score > *').map((value) => parseFloat(value)),
      subs: seen('.matchup-proj > *, .matchup-side [data-ahead$="-left"]'),
      pill: seen('.forecast-pill')[0] || null,
      lead: seen('[data-ahead="verdict"]')[0] || null,
      left: [...card.querySelectorAll('[data-ahead]')].map((node) => node.textContent).join('')
    }
  })

// The time track on Today: sliding along it plays the rest of the week forward by
// projection, and letting go is back at the real score.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })
  const touch = await fingers(context, page)
  const settled = () => page.locator(`${CARD}:not(.is-away)`).waitFor()
  const box = async () => page.locator(`${TRACK} .track-line`).boundingBox()
  // Photos are blocked here, and the initials come once a photo did not.
  await page.waitForFunction((track) => {
    const faces = [...document.querySelectorAll(`${track} .track-face[data-id]`)]
    return faces.length > 0 && faces.every((face) => face.querySelector('.avatar-initials'))
  }, TRACK)

  // Clear of the tab bar, and with room to scroll both ways.
  const middle = () =>
    page.evaluate((track) => window.scrollBy(0, document.querySelector(track).getBoundingClientRect().top - 250), TRACK)
  await middle()
  // The first time, a line says what to do with it, until it was done once.
  const hint = await text(page.locator(`${CARD} .deck-foot`))
  assert.equal(hint, 'Slide the ring to play the week forward')
  const real = (await text(page.locator(CARD))).replace(hint, '8 of yours and 7 of theirs still to play')
  const before = await look(page)
  assert.deepEqual([before.away, before.pill, before.left], [false, null, ''])
  const line = await box()
  const at = (share, y = 45) => [line.x + line.width * share, line.y + y]

  // A finger on it slides the time, and it says so.
  await touch.land(at(0.02))
  await touch.to(at(0.6))
  await page.locator(`${CARD}.is-away`).waitFor()
  const half = await look(page)
  assert.match(half.pill, /^Forecast (Thu|Sun|Mon) \d+:\d\d [AP]M$/)
  assert.equal(half.scores.length, 2, 'only the forecast is in sight, not the real score too')
  assert.equal(await page.locator(`${CARD} .matchup-link`).isVisible(), false)
  await touch.to(at(1.2))
  await page.waitForTimeout(400)
  const end = await look(page)
  const projected = data.leagues[0]
  const sum = projected.roster.filter((player) => player.starter && player.game).reduce((total, player) => total + player.projected, 0)
  assert.ok(Math.abs(end.scores[0] - sum) < 0.06, `it ends on the projection: ${end.scores[0]} for ${sum}`)
  assert.ok(half.scores[0] > 0 && half.scores[0] < end.scores[0])
  assert.match(await text(page.locator(`${CARD} [data-ahead="me-left"]`)), /^Forecast · all played$/)
  assert.equal(await page.locator('.sheet-layer').count(), 0)

  // Backward is the same way, and letting go anywhere is back at now.
  await touch.to(at(0.3))
  await page.waitForTimeout(400)
  const back = await look(page)
  assert.ok(back.scores[0] < half.scores[0])
  // All along, the line under the scores is the difference between the two it stands under.
  for (let share = 0.32; share < 1; share += 0.04) {
    await touch.to(at(share))
    const { scores, lead } = await look(page)
    const by = scores[0] - scores[1]
    const expected = Math.abs(by) < 0.05 ? 'Level' : `${by > 0 ? 'Ahead' : 'Behind'} by ${Math.abs(by).toFixed(1)}`
    assert.equal(lead, expected, `under ${scores.join(' and ')}`)
  }
  await touch.lift()
  await settled()
  assert.equal(await text(page.locator(CARD)), real, 'the real card, to the letter')
  assert.equal((await look(page)).left, '', 'nothing of the forecast stays')
  assert.equal(await page.locator(`${TRACK}`).getAttribute('aria-valuetext'), 'Now, the real score')
  assert.equal(await page.locator('.is-front .deck-name').innerText(), projected.name, 'the deck kept still')

  // The way ends: a second finger, a call, a turned phone, leaving the app.
  for (const [what, finish] of [
    ['a second finger', () => touch.land(at(0.5, -160), 2)],
    ['a call', () => touch.cancel()],
    ['turning the phone', () => page.evaluate(() => window.dispatchEvent(new Event('resize')))]
  ]) {
    await touch.land(at(0.1))
    await touch.to(at(0.7))
    await page.locator(`${CARD}.is-away`).waitFor()
    await finish()
    await settled().catch(() => assert.fail(`${what} ends the slide`))
    await touch.cancel()
  }

  // Up and down on it scrolls the page, and plays nothing.
  await page.evaluate(() => {
    window.played = false
    new MutationObserver(() => (window.played ||= document.querySelector('.is-front .deck-face').classList.contains('is-away'))).observe(
      document.querySelector('.is-front .deck-face'), { attributes: true }
    )
  })
  const top = await page.evaluate(() => window.scrollY)
  await touch.land(at(0.5))
  await touch.to(at(0.52, -155), { steps: 12 })
  await page.waitForFunction((top) => window.scrollY > top + 60, top)
  await touch.lift()
  assert.equal(await page.evaluate(() => window.played), false, 'scrolling plays nothing')
  await page.waitForTimeout(300)
  await middle()

  // A tap plays one part of the week, waits, and comes back. It opens nothing.
  const spot = await box()
  await page.touchscreen.tap(spot.x + 30, spot.y + 45)
  await page.locator(`${CARD}.is-away`).waitFor()
  await page.waitForTimeout(1200)
  assert.equal((await look(page)).away, true, 'it stays for a moment')
  await settled()
  assert.equal(await page.locator('.sheet-layer').count(), 0)

  // The same with a keyboard, in words too.
  const track = page.locator(TRACK)
  await track.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(() => /^Forecast for .* to \d+%|^Forecast for .*%.* to win$/.test(document.querySelector('.is-front .track').getAttribute('aria-valuetext')))
  await page.waitForFunction(() => document.querySelector('.is-front .track').getAttribute('aria-valuenow') === '100')
  await page.keyboard.press('Home')
  await settled()
  await page.keyboard.press('ArrowRight')
  await page.locator(`${CARD}.is-away`).waitFor()
  await page.keyboard.press('Escape')
  await settled()
  assert.equal(await text(page.locator(CARD)), real)

  // New data in the middle: the finger keeps its place, and the real score is the new one.
  await touch.land(at(0.1))
  await touch.to(at(0.6))
  const mid = await look(page)
  for (const player of data.leagues[0].roster) if (player.starter && player.game) player.projected += 5
  const loaded = page.waitForResponse('**/data/dashboard.json*')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await loaded
  await page.waitForFunction((was) => parseFloat(document.querySelector('.is-front [data-ahead="me"]').textContent) > was + 1, mid.scores[0])
  assert.equal((await look(page)).away, true, 'still under the finger')
  // The games are over in the next one: the track goes, and takes its forecast with it.
  for (const league of data.leagues) league.matchup = null
  const again = page.waitForResponse('**/data/dashboard.json*')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await again
  await page.locator('.is-front .summary').waitFor()
  assert.equal(await page.locator('.track').count() + (await page.locator('.is-away').count()), 0)
  await touch.lift()
  await context.close()

  // A mouse slides it too. With less motion it is back at once.
  {
    const { context, page } = await open(browser, dashboard(), { errors, reducedMotion: 'reduce' })
    await page.locator(TRACK).evaluate((track) => window.scrollBy(0, track.getBoundingClientRect().top - 250))
    const line = await page.locator(`${TRACK} .track-line`).boundingBox()
    await page.mouse.move(line.x + 5, line.y + 45)
    await page.mouse.down()
    await page.mouse.move(line.x + line.width / 2, line.y + 45, { steps: 4 })
    await page.locator(`${CARD}.is-away`).waitFor()
    await page.mouse.up()
    assert.equal((await look(page)).away, false)
    await context.close()
  }

  // Nothing to slide once the week is over.
  {
    const DONE = '2026-11-10T06:00:00Z'
    const over = dashboard()
    over.generatedAt = DONE
    const { context, page } = await open(browser, over, { errors, at: DONE })
    await page.locator('.is-front .matchup').waitFor()
    assert.equal(await page.locator('.track').count(), 0)
    await context.close()
  }

  assert.deepEqual(errors, [])
}
