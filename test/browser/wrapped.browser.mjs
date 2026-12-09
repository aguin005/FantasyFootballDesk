import assert from 'node:assert/strict'
import fs from 'node:fs'
import { dashboard, open, text } from './helpers.mjs'

const SHOTS = process.env.SHOTS

async function openWrapped(page) {
  await page.locator('.wrapped-card').click()
  const dialog = page.getByRole('dialog', { name: 'Your 2026 season, wrapped' })
  await dialog.waitFor()
  await page.waitForTimeout(400)
  return dialog
}
const slide = (page) => page.locator('.wrapped').getAttribute('data-slide')

export default async function run(browser) {
  const errors = []
  const data = dashboard()

  // The story plays through, with every slide this season has numbers for.
  {
    const { context, page } = await open(browser, data, { errors })
    const card = page.locator('.wrapped-card')
    assert.match(await text(card), /^2026 Wrapped Your season, unwrapped\. 8 weeks in\.$/i)
    const dialog = await openWrapped(page)
    assert.equal(await page.locator('.wrapped-progress span').count(), 12)
    assert.notEqual(await page.locator('main.page').getAttribute('inert'), null)
    const order = []
    for (let i = 0; i < 12; i++) {
      order.push(await slide(page))
      if (SHOTS) {
        await page.waitForTimeout(1300)
        await page.screenshot({ path: `${SHOTS}/wrapped-${String(i + 1).padStart(2, '0')}-${order[i]}.png` })
      }
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(80)
    }
    assert.deepEqual(order, ['intro', 'opener', 'points', 'players', 'games', 'cards', 'windows', 'home', 'bench', 'twin', 'movie', 'summary'])
    assert.equal(await slide(page), 'summary', 'the last slide waits')

    // The words on a few of them.
    await page.keyboard.press('ArrowLeft')
    assert.match(await text(dialog.locator('.poster-title')), /^the thriller$/i)
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft')
    assert.equal(await slide(page), 'points')
    await page.waitForTimeout(1800)
    assert.equal(await text(dialog.locator('.wrap-big')), '891.6', 'the total counts up to the real number')
    assert.match(await text(dialog.locator('.wrap-body')), /^That is 111\.5 a week, more than 2 of the 3 other managers\. Your best was 130\.1 in week 5\.$/)

    // Taps: the left third goes back, the rest goes on.
    const stage = page.locator('.wrapped-stage')
    const box = await stage.boundingBox()
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.5)
    assert.equal(await slide(page), 'players')
    await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.5)
    assert.equal(await slide(page), 'points')

    // A finished timer moves on, unless paused.
    await page.addStyleTag({ content: '.wrapped-progress i.is-timed { animation-duration: 500ms !important }' })
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(750)
    assert.equal(await slide(page), 'games', 'the slide timed out and advanced once')
    await dialog.getByRole('button', { name: 'Pause', exact: true }).click()
    assert.equal(await dialog.getByRole('button', { name: 'Play', exact: true }).getAttribute('aria-pressed'), 'true')
    await page.waitForTimeout(700)
    assert.equal(await slide(page), 'games', 'paused')
    await dialog.getByRole('button', { name: 'Play', exact: true }).click()
    // The moment the next slide arrives, the timers go back to their own length,
    // in the same frame, so nothing else times out.
    await page.waitForFunction(() => {
      const arrived = document.querySelector('.wrapped')?.dataset.slide === 'cards'
      if (arrived) for (const tag of document.querySelectorAll('style')) if (tag.textContent.includes('500ms')) tag.remove()
      return arrived
    })
    await dialog.getByRole('button', { name: 'Pause', exact: true }).click()
    assert.equal(await slide(page), 'cards')

    // Trading cards flip, and swiping through them is not a slide change.
    const first = dialog.locator('.trading-card').first()
    assert.match(await first.getAttribute('aria-label'), /^Josh Allen, Gold foil card 1 of 5\. Tap for stats\.$/)
    await first.click()
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    assert.match(await text(first.locator('.is-back')), /8 starts/)
    await dialog.locator('.card-rail').evaluate((rail) => rail.scrollBy({ left: 300 }))
    await page.waitForTimeout(200)
    assert.equal(await slide(page), 'cards')

    // Hold to pause: a long press does not change the slide.
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.15)
    await page.mouse.down()
    await page.waitForTimeout(450)
    assert.equal(await page.locator('.wrapped-progress i').evaluate((bar) => bar.style.animationPlayState), 'paused')
    await page.mouse.up()
    assert.equal(await slide(page), 'cards')

    // Share: the card is drawn and saved where the browser cannot share files.
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
    assert.equal(await slide(page), 'summary')
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Share' }).click()])
    assert.equal(download.suggestedFilename(), 'wrapped-2026.png')
    const png = fs.readFileSync(await download.path())
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1920], 'story sized')
    if (SHOTS) fs.copyFileSync(await download.path(), `${SHOTS}/wrapped-share.png`)
    await dialog.locator('.wrap-hint', { hasText: 'Saved to your downloads.' }).waitFor()
    await dialog.getByRole('button', { name: 'Watch again' }).click()
    assert.equal(await slide(page), 'intro')

    // Escape closes, and focus goes back to the card that opened it.
    await page.keyboard.press('Escape')
    await page.waitForTimeout(450)
    assert.equal(await page.locator('.wrapped').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'wrapped-card press')
    assert.equal(await page.locator('main.page').getAttribute('inert'), null)

    // A swipe down closes it too.
    await openWrapped(page)
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + 420, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(450)
    assert.equal(await page.locator('.wrapped').count(), 0)
    await context.close()
  }

  // The rings ripple, and hold still when the device asks for less motion.
  for (const [motion, moves] of [['no-preference', true], ['reduce', false]]) {
    const { context, page } = await open(browser, data, { errors, reducedMotion: motion })
    const ring = page.locator('.wrapped-card-rings path').nth(6)
    const before = await ring.getAttribute('d')
    await page.waitForTimeout(500)
    assert.equal((await ring.getAttribute('d')) !== before, moves, motion)
    await context.close()
  }

  // A season with less on file skips the slides it has nothing for.
  {
    const trimmed = structuredClone(data)
    for (const league of trimmed.leagues) {
      league.results = []
      for (const week of league.history.weeks) week.players = week.players.filter((player) => player.starter)
    }
    const { context, page } = await open(browser, trimmed, { errors })
    await openWrapped(page)
    assert.equal(await page.locator('.wrapped-progress span').count(), 10, 'no bench and no twin')
    await context.close()
  }

  // No history at all, an older saved copy, means no Wrapped.
  {
    const older = structuredClone(data)
    for (const league of older.leagues) delete league.history
    const { context, page } = await open(browser, older, { errors })
    assert.equal(await page.locator('.wrapped-card').count(), 0)
    await context.close()
  }

  assert.deepEqual(errors, [])
}
