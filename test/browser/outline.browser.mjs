import assert from 'node:assert/strict'
import { NOW, URL, dashboard, playwright, sealedDashboard, text } from './helpers.mjs'

const SHOTS = process.env.SHOTS
const SCREENS = ['iPhone SE', 'iPhone 14 Pro', 'iPhone 14 Pro landscape', 'iPad Pro 11', 'Desktop Chrome']

/** A page whose script, stylesheet and data each wait until they are let through. */
async function hold(browser, data, options, errors) {
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/New_York', ...options })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.clock.setFixedTime(new Date(NOW))
  await page.addInitScript(() => {
    window.shifts = []
    new PerformanceObserver((list) => window.shifts.push(...list.getEntries().map((entry) => entry.value))).observe({ type: 'layout-shift', buffered: true })
  })
  await page.route(/espncdn|sleepercdn|api\.sleeper\.app/, (route) => route.abort())
  const held = (pattern, answer) => {
    let release
    const released = new Promise((resolve) => (release = resolve))
    let ask
    const asked = new Promise((resolve) => (ask = resolve))
    page.route(pattern, async (route) => {
      ask()
      await released
      await answer(route).catch(() => {})
    })
    return { asked, release }
  }
  const pass = (route) => route.continue()
  return {
    context,
    page,
    script: held('**/assets/*.js', pass),
    styles: held('**/assets/*.css', pass),
    data: held('**/data/dashboard.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }))
  }
}

/** Where each part of the outline is and how it is drawn. */
const look = () => ({
  height: document.documentElement.scrollHeight,
  background: getComputedStyle(document.body).backgroundColor,
  parts: [...document.querySelectorAll('.page, .hero-title, .skeleton')].map((part) => {
    const { x, y, width, height } = part.getBoundingClientRect()
    const { borderRadius, backgroundImage, backgroundSize, animationName } = getComputedStyle(part)
    return [x, y, width, height, borderRadius, backgroundImage, backgroundSize, animationName].join(' ')
  })
})

// The outline of the app shows before the script and the stylesheet arrive, and
// becomes the app without moving.
export default async function run(browser) {
  const { devices } = playwright()
  const errors = []
  const data = dashboard()

  for (const [device, reducedMotion] of SCREENS.flatMap((name) => [[name, 'no-preference'], [name, 'reduce']])) {
    const where = `${device}, reduced motion ${reducedMotion}`
    const { context, page, script, styles, data: file } = await hold(browser, data, { ...devices[device], reducedMotion }, errors)
    await page.goto(URL, { waitUntil: 'commit' })
    const outline = page.getByRole('main', { name: 'Loading your leagues' })
    await outline.waitFor()
    assert.equal(await outline.getAttribute('aria-busy'), 'true')
    // Two frames, so it has been painted and not only read.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const before = await page.evaluate(look)
    assert.equal(before.parts.length, 7, where)
    const picture = await page.screenshot(SHOTS ? { path: `${SHOTS}/outline-${where.replace(/\W+/g, '-')}.png` } : {})
    await page.evaluate(() => {
      window.first = document.querySelector('.skeleton')
      window.started = window.first.getAnimations()[0]?.startTime
    })

    // The script alone does not start the app: it would show without its styles.
    script.release()
    await page.waitForTimeout(150)
    assert.equal(await Promise.race([file.asked.then(() => 'started'), page.waitForTimeout(50)]), undefined, `${where}: waits for the stylesheet`)

    // With both in, React takes over the outline as it stands.
    styles.release()
    await file.asked
    assert.deepEqual(await page.evaluate(look), before, `${where}: the same picture with the stylesheet`)
    // Without the shimmer, down to the pixel.
    if (reducedMotion === 'reduce') assert.ok(picture.equals(await page.screenshot()), `${where}: the same pixels`)
    assert.equal(await page.evaluate(() => window.first.isConnected), true, `${where}: the outline is kept, not drawn again`)
    assert.equal(await page.evaluate(() => window.first.getAnimations()[0]?.startTime), await page.evaluate(() => window.started), `${where}: the shimmer does not start over`)
    assert.deepEqual(await page.evaluate(() => window.shifts), [], `${where}: nothing moved`)

    file.release()
    await page.locator('.large-title').waitFor()
    assert.equal(await page.locator('.skeleton').count(), 0)
    assert.equal(await page.getByRole('main').count(), 1)
    await context.close()
  }

  // Locked with a PIN, the outline gives way to the PIN screen.
  {
    const { data: sealed } = sealedDashboard('482913')
    const { context, page, script, styles, data: file } = await hold(browser, sealed, devices['iPhone 14 Pro'], errors)
    await page.goto(URL, { waitUntil: 'commit' })
    await page.locator('.skeleton').first().waitFor()
    for (const part of [script, styles, file]) part.release()
    await page.locator('.pin').waitFor()
    assert.equal(await page.locator('.skeleton').count(), 0)
    await context.close()
  }

  // A script that cannot be loaded, or is not allowed to run, is said so.
  {
    const { context, page, styles } = await hold(browser, data, devices['iPhone 14 Pro'], errors)
    await page.route('**/assets/*.js', (route) => route.abort())
    styles.release()
    await page.goto(URL, { waitUntil: 'commit' })
    assert.equal(await text(page.getByRole('alert')), 'League Desk could not load. Check your connection and try again.')
    assert.equal(await page.locator('.skeleton').count(), 0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/outline-no-load.png` })
    await page.unroute('**/assets/*.js')
    await page.route('**/data/dashboard.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) }))
    await page.getByRole('link', { name: 'try again' }).click()
    await page.locator('.large-title').waitFor()
    await context.close()
  }
  {
    const context = await browser.newContext({ ...devices['iPhone 14 Pro'], javaScriptEnabled: false })
    const page = await context.newPage()
    await page.goto(URL)
    assert.equal(await page.locator('.skeleton').first().isVisible(), false)
    assert.match(await text(page.locator('body')), /^League Desk needs JavaScript\./)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/outline-no-script.png` })
    await context.close()
  }

  // Safari needs both of these, and these checks run in Chrome, which does not: enough
  // text to show the outline before the script is in, and an inline script behind the
  // stylesheet, without which the app starts before its styles.
  const built = await (await fetch(URL)).text()
  assert.ok(built.match(/<main[^]*<\/main>/)[0].replace(/<[^>]*>|\s/g, '').length > 200)
  assert.match(built, /<link rel="stylesheet"[^>]*>\s*<script>[^<]+<\/script>\s*<\/body>/)

  assert.deepEqual(errors, [])
}
