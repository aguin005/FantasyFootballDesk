import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'
import { fingers } from './fingers.mjs'

const front = (page) => page.locator('.is-front .deck-name').innerText()
/** Waits until the cards lie still with this league in front, and the rest of Today with it. */
const rests = async (page, name, tell) => {
  await page
    .waitForFunction((name) => {
      const card = document.querySelector('.deck-card.is-front')
      const { e, f, b } = new DOMMatrix(getComputedStyle(card).transform)
      const deck = document.querySelector('.deck')
      return card.querySelector('.deck-name').textContent === name && e === 0 && b === 0 && Math.abs(deck.offsetHeight - f - card.offsetHeight) < 1
    }, name)
    .catch(() => assert.fail(tell || `${name} comes to rest in front`))
}
/** The league every other tab is about. */
const chosen = async (page) => {
  await page.keyboard.press('2')
  const name = await text(page.locator('.league-chip.is-active .league-label'))
  await page.keyboard.press('1')
  await page.locator('.deck').waitFor()
  return name
}

// The deck of leagues on Today: flick the front card aside for the next one, or tap
// the edge of another to pull it out.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const [one, two] = data.leagues.map((league) => league.name)
  const { context, page } = await open(browser, data, { errors })
  const touch = await fingers(context, page)
  const sides = await page.locator('.is-front .matchup-sides').boundingBox()
  const y = sides.y + 30
  const carry = async (by, options = { steps: 4, wait: 0 }) => {
    await touch.land([200 - by / 2, y])
    await touch.to([200 + by / 2, y + 4], options)
    await touch.lift()
  }
  // Over in 40 milliseconds, which only the page itself can keep to on a busy machine.
  const flick = (by) =>
    page.evaluate(
      ([x, y, by]) => {
        const send = (type, x) =>
          document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y }))
        send('pointerdown', x)
        for (const step of [1, 2, 3, 4]) {
          for (const from = performance.now(); performance.now() - from < 10; );
          send('pointermove', x + (by * step) / 4)
        }
        send('pointerup', x + by)
      },
      [200, y, by]
    )

  await rests(page, one)
  assert.equal(await page.locator('.league-chip').count(), 0, 'the deck stands in for the league buttons')
  assert.deepEqual(await page.locator('.deck-edge').evaluateAll((all) => all.map((node) => node.getAttribute('aria-checked'))), ['true', 'false'])
  // What lies behind is not there for a keyboard or a screen reader, apart from its edge.
  assert.deepEqual(await page.locator('.deck-body').evaluateAll((all) => all.map((node) => node.inert)), [false, true])

  // Put aside, to either side, it makes way for the next one, and the rest of the app follows.
  await carry(-170)
  await rests(page, two)
  assert.equal(await chosen(page), two)
  await rests(page, two, 'the deck is as it was left')
  await carry(170)
  await rests(page, one)
  assert.equal(await chosen(page), one)
  // A quick flick does, however short.
  await flick(-50)
  await rests(page, two)
  await flick(50)
  await rests(page, one)

  // Dragged a little and let go, it lies back down. Nothing is chosen and nothing opens.
  await carry(-70, { steps: 8, wait: 40 })
  await rests(page, one)
  await carry(-12, { steps: 4, wait: 40 })
  await rests(page, one)
  assert.equal(await page.locator('.sheet-layer').count(), 0, 'letting go of a card is no tap')
  // Far out and brought back is no flick either.
  await touch.land([300, y])
  await touch.to([60, y])
  await touch.to([220, y], { steps: 8 })
  await touch.lift()
  await rests(page, one)
  assert.equal(await chosen(page), one)

  // A second finger, a call and a turned phone put it back, however far out it is.
  for (const [what, finish] of [
    ['a second finger', () => touch.land([300, y + 60], 2)],
    ['a call', () => touch.cancel()],
    ['turning the phone', () => page.evaluate(() => window.dispatchEvent(new Event('resize')))]
  ]) {
    await touch.land([330, y])
    await touch.to([60, y])
    await finish()
    await rests(page, one, `after ${what} the card lies where it was`)
    await touch.cancel()
  }
  assert.equal(await chosen(page), one)

  // Up and down scrolls the page, and the first pixels at the side are the phone's own.
  await touch.land([200, y])
  await touch.to([206, y - 140], { steps: 10 })
  await page.waitForFunction(() => window.scrollY > 60)
  await touch.lift()
  await page.waitForTimeout(300)
  await page.evaluate(() => window.scrollTo(0, 0))
  await touch.land([18, y])
  await touch.to([180, y])
  assert.equal(await page.locator('.deck.is-dragged').count(), 0, "the phone's swipe back is left alone")
  await touch.lift()
  await rests(page, one)
  // Chromium makes no click of a tap this soon after a sideways drag nobody took.
  await page.waitForTimeout(600)

  // The old ways: a tap on the card opens the head to head, one on an edge picks that league.
  await page.locator('.is-front .matchup').tap()
  await page.locator('.sheet-layer.is-open .sheet-title', { hasText: 'matchup' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })
  await page.locator('.deck-card:not(.is-front) .deck-edge').tap()
  await rests(page, two)
  const radio = page.getByRole('radio', { name: one })
  await radio.focus()
  await page.keyboard.press('Enter')
  await rests(page, one)
  assert.equal(await radio.getAttribute('aria-checked'), 'true')

  // Picked in Lineup, it lies in front on Today.
  await page.keyboard.press('2')
  await page.locator('.league-chip', { hasText: two }).click()
  await page.keyboard.press('1')
  await rests(page, two)

  // Gone to another tab with the card still on its way out, the choice counts.
  await carry(170)
  assert.equal(await chosen(page), one)

  // A tap on the new front card while the old one is still in the air opens the right one.
  await rests(page, one)
  await carry(-170)
  await page.touchscreen.tap(200, y)
  await page.locator('.sheet-layer.is-open').waitFor()
  assert.match(await text(page.locator('.h2h-head')), new RegExp(data.leagues[1].teamName.replace(/[^\w ]/g, '.')))
  await page.keyboard.press('Escape')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })
  await rests(page, two)

  // New data in the middle of a drag: the card stays in the hand.
  const publish = async () => {
    const loaded = page.waitForResponse('**/data/dashboard.json*')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await loaded
  }
  await touch.land([300, y])
  await touch.to([200, y])
  data.generatedAt = '2026-11-03T15:59:00.000Z'
  data.leagues[1].record = '9-9'
  await publish()
  await page.locator('.is-front .deck-record', { hasText: '9-9' }).waitFor()
  assert.equal(await page.locator('.deck.is-dragged').count(), 1)
  await touch.to([200, y + 60])
  assert.equal(await page.locator('.ptr').count(), 0, 'a card in the hand is no pull to refresh')
  await touch.to([190, y + 60], { wait: 60 })
  // Its league left, in the next one. What is left is one card, lying still.
  data.leagues.pop()
  data.generatedAt = '2026-11-03T15:59:30.000Z'
  await publish()
  await page.locator('.deck.is-single .matchup-top', { hasText: one }).waitFor()
  await touch.lift()
  assert.equal(await page.locator('.deck-edge, .league-chip').count(), 0, 'one league needs no deck')
  assert.equal(await page.locator('.deck-card').evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).e), 0)
  await context.close()

  // More leagues than have room: the buttons stay, and the cards behind are slivers.
  {
    const many = dashboard()
    const last = many.leagues.at(-1)
    for (const id of ['a', 'b', 'c', 'd']) many.leagues.push({ ...last, id: `espn:${id}`, name: `Sample league with a rather long name ${id}` })
    const { context, page } = await open(browser, many, { errors, reducedMotion: 'reduce' })
    const ends = (name) => page.waitForFunction((name) => document.querySelector('.is-front .matchup-top').textContent.includes(name) && document.querySelector('.league-chip.is-active').textContent.includes(name), name)
    await ends(one)
    assert.ok((await page.locator('.deck').evaluate((node) => node.offsetHeight - document.querySelector('.deck-card.is-front').offsetHeight)) < 30, 'the page is not pushed down')
    await page.locator('.league-chip').nth(4).click()
    await ends('long name c')
    const touch = await fingers(context, page)
    await touch.land([300, y + 60])
    await touch.to([100, y + 60], { steps: 4 })
    await touch.lift()
    await ends(one)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 393, 'nothing is wider than the screen')
    await context.close()
  }

  // What cannot be seen is pointed out, one thing a visit, and each only once.
  {
    const { context, page } = await open(browser, dashboard(), { errors })
    const foot = page.locator('.is-front .deck-foot .deck-hint')
    await page.locator('.is-front .track').evaluate((track) => window.scrollBy(0, track.getBoundingClientRect().top - 250))
    assert.match(await foot.innerText(), /^Slide the ring/)
    await page.locator('.track.is-nudging').waitFor()
    await page.reload()
    await foot.waitFor()
    assert.match(await foot.innerText(), /^Flick the card/)
    // Waved away, it is gone for good.
    await foot.click()
    await foot.waitFor({ state: 'detached' })
    await page.reload()
    await page.locator('.is-front .deck-foot').waitFor()
    assert.equal(await foot.count(), 0)
    assert.equal(await text(page.locator('.is-front .deck-foot')), '8 of yours and 7 of theirs still to play')
    assert.equal(await front(page), one)
    await context.close()
  }

  assert.deepEqual(errors, [])
}
