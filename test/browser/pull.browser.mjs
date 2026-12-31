import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// Pull to refresh with real touches. The indicator moves half as far as the
// finger, and a pull counts once it has moved 72 px, so 144 px of finger.
const X = 200
const TOP = 150
const SHORT = 142
const LONG = 144

export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors, reducedMotion: 'reduce' })
  const touch = await toucher(context, page)
  const ptr = page.locator('.ptr')
  const toast = (text) => page.locator('.toast', { hasText: text }).waitFor()
  const gone = () => ptr.waitFor({ state: 'detached' })
  /** Waits until the indicator is drawn for a finger this far down. */
  const drawnAt = (moved) =>
    page.waitForFunction((y) => document.querySelector('.ptr')?.style.transform === `translateY(${y}px)`, moved / 2 - 20)

  // Every download of the full file, answered with what is in served once held is let go.
  let downloads = 0
  let served = data
  let held = Promise.resolve()
  const serveFrom = (target) =>
    target.route('**/data/dashboard.json*', async (route) => {
      downloads++
      await held
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(served) })
    })
  await serveFrom(page)
  await page.waitForLoadState('networkidle')

  // A drag redraws the indicator and nothing else. React hands an element new
  // props each time the component that made it renders, so the same props object
  // after the drag means the app did not render again.
  await page.evaluate(() => {
    const propsOf = (node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$'))]
    const parts = ['.app', 'main.page', '.ambient-rings', '.large-title', '.view > *', '.schedule-tab']
    window.renderedSince = () => parts.filter((part) => propsOf(document.querySelector(part)) !== window.before[part])
    window.before = Object.fromEntries(parts.map((part) => [part, propsOf(document.querySelector(part))]))
    if (Object.values(window.before).some((props) => !props)) throw new Error('React keeps props somewhere else now')
  })
  await touch('touchStart', 0)
  assert.equal(await ptr.count(), 0, 'nothing before the finger moves')
  for (const moved of [40, 60, 80, 100, 120, SHORT]) {
    await touch('touchMove', moved)
    await drawnAt(moved)
  }
  assert.deepEqual(await page.evaluate(() => window.renderedSince()), [], 'a drag does not render the app')

  // The indicator: between the nav bar and the page, fading in as it nears the trigger.
  assert.deepEqual(
    await ptr.evaluate((node) => ({
      className: node.className,
      opacity: Number(node.style.opacity).toFixed(3),
      before: node.previousElementSibling.tagName,
      after: node.nextElementSibling.tagName,
      parent: node.parentElement.className
    })),
    { className: 'ptr glass', opacity: (71 / 72).toFixed(3), before: 'HEADER', after: 'MAIN', parent: 'app' }
  )

  // Released a pixel short, or cancelled, it goes away without asking for anything.
  await touch('touchEnd')
  await gone()
  await touch('touchStart', 0)
  await touch('touchMove', 60)
  await drawnAt(60)
  await touch('touchCancel')
  await gone()

  // Two fingers landing together are a pinch, not a pull. Sent as events, because
  // the browser's own touch input lands the fingers one after the other.
  await page.evaluate(
    ([x, top, moved]) => {
      const send = (type, y) => {
        const touches = [x, x + 60].map((clientX, identifier) => new Touch({ identifier, target: document.body, clientX, clientY: y }))
        window.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : touches }))
      }
      send('touchstart', top)
      send('touchmove', top + moved)
      send('touchend')
    },
    [X, TOP, LONG]
  )
  assert.equal(downloads, 0, 'no refresh from a short, cancelled or two finger pull')

  // Far enough, it refreshes once, and spins until the answer is in.
  let release
  held = new Promise((resolve) => (release = resolve))
  served = { ...data, generatedAt: '2026-11-03T15:59:00.000Z' }
  await pullDown(touch, drawnAt)
  await page.locator('.ptr.is-spinning').waitFor()
  assert.equal(await ptr.evaluate((node) => node.style.cssText), 'transform: translateY(44px); opacity: 1;')
  release()
  await toast('Updated')
  await gone()
  assert.equal(downloads, 1)

  // The next pull compares with what the last one loaded, not with the first copy.
  await pullDown(touch, drawnAt)
  await toast('Already up to date')
  await gone()
  assert.equal(downloads, 2)

  // A sheet that opens in the middle of a pull ends it, and pulling is off until it closes.
  await touch('touchStart', 0)
  await touch('touchMove', LONG)
  await drawnAt(LONG)
  await page.locator('.schedule-tab').evaluate((node) => node.click())
  await page.locator('.sheet-layer.is-open').waitFor()
  // The indicator goes with it. It had stayed on the page until the next pull.
  await gone()
  await touch('touchEnd')
  await touch('touchStart', 0)
  await touch('touchMove', LONG)
  await touch('touchEnd')
  assert.equal(await page.locator('.ptr.is-spinning').count(), 0)
  assert.equal(downloads, 2, 'no refresh behind a sheet')
  await page.keyboard.press('Escape')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })
  await pullDown(touch, drawnAt)
  await toast('Already up to date')
  await gone()
  assert.equal(downloads, 3, 'pulling works again once the sheet is closed')
  await context.close()

  // With no leagues there is no indicator, but a pull still asks again.
  {
    const empty = await open(browser, { ...data, leagues: [] }, { errors, ready: '.splash' })
    await empty.page.waitForLoadState('networkidle')
    await serveFrom(empty.page)
    const pull = await toucher(empty.context, empty.page)
    await pull('touchStart', 0)
    await pull('touchMove', LONG)
    await pull('touchEnd')
    await empty.page.locator('.large-title').waitFor()
    assert.equal(downloads, 4)
    await empty.context.close()
  }

  assert.deepEqual(errors, [])
}

/** Sends real touches, with the finger moved this far down from where it starts. */
async function toucher(context, page) {
  const client = await context.newCDPSession(page)
  return (type, moved = 0) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: /End|Cancel/.test(type) ? [] : [{ x: X, y: TOP + moved }]
    })
}

async function pullDown(touch, drawnAt) {
  await touch('touchStart', 0)
  await touch('touchMove', LONG)
  await drawnAt(LONG)
  await touch('touchEnd')
}
