import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// How things answer a finger: the schedule panel comes out under it, a sheet can be
// dragged by its content and caught on its way in, a chart can be read by sliding,
// and everything that can be tapped shows it.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })
  const client = await context.newCDPSession(page)
  // The finger has a clock of its own, 20 ms an event, so its speed is the same on a
  // busy machine. Each event is waited for until the page has had it.
  await page.evaluate(() => {
    Object.defineProperty(Event.prototype, 'timeStamp', { get: () => window.fingerClock })
    window.felt = 0
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(type, () => window.felt++, true)
  })
  let clock = 0
  const touch = async (type, x, y) => {
    clock += 20
    const next = await page.evaluate((clock) => ((window.fingerClock = clock), window.felt + 1), clock)
    await client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await page.waitForFunction((next) => window.felt >= next, next)
  }
  const drawn = (axis) =>
    page.locator('.sheet').evaluate((node, axis) => new DOMMatrix(getComputedStyle(node).transform)[axis === 'x' ? 'm41' : 'm42'], axis)
  const settled = () => page.waitForFunction(() => document.querySelector('.sheet-layer.is-open .sheet')?.getAnimations().length === 0)
  const closed = () => page.locator('.sheet-layer').waitFor({ state: 'detached' })
  const tab = await page.locator('.schedule-tab').boundingBox()
  const [x, y] = [tab.x + tab.width / 2, tab.y + tab.height / 2]

  // The panel's edge stays under the finger, out and back in again.
  await touch('touchStart', x, y)
  await touch('touchMove', x - 20, y)
  await page.locator('.sheet-layer.is-open').waitFor()
  for (const at of [300, 180, 260]) {
    await touch('touchMove', at, y)
    const left = await page.locator('.sheet').evaluate((node) => node.getBoundingClientRect().left)
    assert.ok(Math.abs(left - at) < 1, `the panel's edge is at ${left}, the finger at ${at}`)
  }
  // Let go past half way it opens, and short of that it goes back.
  await touch('touchMove', 120, y)
  await touch('touchEnd')
  await settled()
  assert.equal(await drawn('x'), 0)
  await page.locator('.sheet-close').click()
  await closed()
  await touch('touchStart', x, y)
  await touch('touchMove', 330, y)
  await page.locator('.sheet-layer.is-open').waitFor()
  clock += 150
  await touch('touchEnd')
  await closed()
  // Pressed, it squeezes where it is. It had dropped by half its height.
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.waitForTimeout(300)
  const pressed = await page.locator('.schedule-tab').boundingBox()
  assert.ok(Math.abs(pressed.y + pressed.height / 2 - y) < 1, 'the tab stays where it is under a press')
  await page.mouse.up()
  await settled()
  await page.locator('.sheet-close').click()
  await closed()

  // By its content, a sheet comes down with the finger, and turned around the same
  // finger scrolls it.
  await page.locator('.is-front .matchup').tap()
  await settled()
  const scroll = () => page.locator('.sheet-body').evaluate((node) => node.scrollTop)
  await touch('touchStart', 150, 300)
  await touch('touchMove', 150, 340)
  await touch('touchMove', 150, 360)
  assert.equal(await drawn('y'), 60)
  await touch('touchMove', 150, 250)
  assert.deepEqual([await drawn('y'), await scroll()], [0, 50])
  clock += 150
  await touch('touchEnd')
  await settled()
  await page.locator('.sheet.is-scrolled').waitFor()
  await page.locator('.sheet-body').evaluate((node) => (node.scrollTop = 0))

  // A slow pull that ends in a flick closes it, though it went less than the distance.
  await touch('touchStart', 150, 300)
  await touch('touchMove', 150, 320)
  clock += 200
  await touch('touchMove', 150, 330)
  await touch('touchMove', 150, 380)
  await touch('touchEnd')
  await closed()

  // Touched on its way in, it stops there, and goes on when the finger lifts. Slowed
  // down, so a busy machine still gets there before the sheet has arrived.
  await client.send('Animation.enable')
  await client.send('Animation.setPlaybackRate', { playbackRate: 0.1 })
  await page.locator('.is-front .matchup').tap()
  await page.waitForFunction(() => {
    const node = document.querySelector('.sheet-layer.is-open .sheet')
    return node && new DOMMatrix(getComputedStyle(node).transform).m42 < innerHeight * 0.7
  })
  await touch('touchStart', 190, 620)
  const caught = await drawn('y')
  await page.waitForTimeout(200)
  assert.ok(caught > 0, 'the sheet was still on its way')
  assert.equal(await drawn('y'), caught, 'it holds still under the finger')
  await client.send('Animation.setPlaybackRate', { playbackRate: 1 })
  await touch('touchEnd')
  await settled()
  assert.equal(await drawn('y'), 0)
  // Scrolled down, a drag only scrolls.
  await page.locator('.sheet-body').evaluate((node) => (node.scrollTop = 50))
  await touch('touchStart', 150, 300)
  await touch('touchMove', 150, 330)
  assert.equal(await drawn('y'), 0, 'a scrolled sheet scrolls back first')
  await touch('touchEnd')
  await page.locator('.sheet-close').click()
  await closed()

  // One slide across a player's chart reads out week after week.
  await page.keyboard.press('2')
  await page.locator('main .row').first().tap()
  await settled()
  const chart = await page.locator('.chart-cols').boundingBox()
  const weeks = await page.locator('.chart-col').count()
  const middle = (week) => chart.x + ((week - 0.5) / weeks) * chart.width
  await touch('touchStart', middle(1), chart.y + 60)
  for (const week of [2, 3, 4]) {
    await touch('touchMove', middle(week), chart.y + 60)
    await page.locator('.chart-readout', { hasText: `Week ${week}` }).waitFor()
  }
  await touch('touchEnd')
  assert.equal(await drawn('y'), 0, 'the sheet stays where it is meanwhile')
  assert.equal(await page.locator('.chart-col.is-active').getAttribute('aria-label'), await page.locator('.chart-col').nth(3).getAttribute('aria-label'))
  await page.keyboard.press('Escape')
  await closed()

  // Everything that can be tapped looks different under a finger.
  const look = (node) => {
    const { transform, opacity, backgroundColor } = getComputedStyle(node)
    return [transform, opacity, backgroundColor].join()
  }
  for (const [key, selectors] of [
    ['1', ['.link-btn', '.story-link', 'button.row', '.is-front .matchup', '.playoff', '.deck-edge', '.tab', '.nav .icon-btn']],
    ['2', ['.seg-item', '.league-chip']],
    ['3', ['.chip', '.player-chip', 'a.story-headline']],
    ['5', ['.picker', '.trade-seg .seg-item']]
  ]) {
    await page.keyboard.press(key)
    for (const selector of selectors) {
      const target = page.locator(`${selector}:visible`).last()
      await target.scrollIntoViewIfNeeded()
      await target.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
      // The whole card gives way under a finger on the matchup.
      const answers = selector.includes('.matchup') ? page.locator('.is-front .deck-face') : target
      const before = await answers.evaluate(look)
      // A picker opens at once under a mouse, so the state is set and not pressed.
      const { root } = await client.send('DOM.getDocument')
      await target.evaluate((node) => node.setAttribute('data-pressed', ''))
      const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-pressed]' })
      await client.send('CSS.enable')
      await client.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
      await page.waitForTimeout(150)
      assert.notEqual(await answers.evaluate(look), before, `${selector} answers a press`)
      await client.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
      await target.evaluate((node) => node.removeAttribute('data-pressed'))
    }
  }

  await context.close()
  assert.deepEqual(errors, [])
}
