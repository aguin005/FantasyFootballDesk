import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'
import { fingers } from './fingers.mjs'

const OPEN = '.peek:not(.is-out)'

/** Whoever the panel shows, by the place of its reel. */
const shown = (page) =>
  page.evaluate(() => {
    const reel = document.querySelector('.peek-reel > div')
    return reel.children[Math.round(-parseFloat(reel.style.transform.slice(11)) / 76)].querySelector('.peek-name > span').textContent
  })
const shows = (page, name) =>
  page.waitForFunction((name) => document.querySelector('.is-peeked .name')?.textContent === name, name).then(async () => assert.equal(await shown(page), name))

// Hold a player in the lineup for their season, and run down the list with it.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })
  const touch = await fingers(context, page)
  const closed = async (what) => {
    await page.locator(OPEN).waitFor({ state: 'hidden' }).catch(() => assert.fail(`${what} closes it`))
    assert.equal(await page.locator('.is-peeked, .is-peeking').count(), 0, what)
  }

  // The first time, the first row shows that it can be held, with one line of words.
  await page.keyboard.press('2')
  await page.locator('.peek-list').waitFor()
  await page.locator('.toast', { hasText: 'Hold a player for their season' }).waitFor()
  assert.equal(await page.locator('.peek-list.is-nudging').count(), 1)

  const rows = await page.locator('[data-player]').evaluateAll((all) =>
    all.map((row) => {
      const box = row.getBoundingClientRect()
      return { name: row.querySelector('.name').textContent, y: box.top + box.height / 2 }
    })
  )
  assert.equal(await page.locator('.peek').count(), 0, 'nothing is drawn for it before a finger comes')

  // Held, the season of that player opens, and sliding on is the next one, and back.
  await touch.land([220, rows[0].y])
  await page.locator(OPEN).waitFor()
  await shows(page, rows[0].name)
  await page.locator('.toast').waitFor({ state: 'detached' })
  const weeks = data.leagues[0].roster.find((player) => player.name === rows[0].name).gameLog.weeks
  const best = weeks.reduce((top, week) => (week[2] > top[2] ? week : top))
  assert.match(await text(page.locator('.peek-foot').first()), new RegExp(`best ${best[2].toFixed(1)} in week ${best[0]}`))
  await touch.to([220, rows[1].y])
  await shows(page, rows[1].name)
  await touch.to([220, rows[0].y])
  await shows(page, rows[0].name)
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'the page stays where it is')
  assert.equal(await page.locator('.ptr').count(), 0, 'and is not pulled')
  await touch.lift()
  await closed('letting go')
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.sheet-layer').count(), 0, 'letting go is no tap')

  // At the end of the screen the list moves along, down to the last player and no further.
  await touch.land([220, rows[1].y])
  await page.locator(OPEN).waitFor()
  await touch.to([220, 640])
  await shows(page, rows.at(-1).name)
  const bottom = () => page.evaluate(() => window.innerHeight - [...document.querySelectorAll('[data-player]')].at(-1).getBoundingClientRect().bottom)
  await page.waitForFunction(() => window.innerHeight - [...document.querySelectorAll('[data-player]')].at(-1).getBoundingClientRect().bottom > 110)
  await page.waitForTimeout(200)
  const end = await page.evaluate(() => window.scrollY)
  assert.ok((await bottom()) < 150, 'the last one stops above the tab bar')
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.scrollY), end)
  await touch.lift()
  await closed('letting go at the end')
  await page.evaluate(() => window.scrollTo(0, 0))

  // The old way: a tap opens the sheet, a slow one too, and so does a keyboard.
  const sheet = async (who) => {
    await page.locator('.sheet-layer.is-open #player-sheet-title', { hasText: who }).waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.sheet-layer').waitFor({ state: 'detached' })
  }
  await page.locator('[data-player] .row').nth(1).tap()
  await sheet(rows[1].name)
  await page.evaluate(
    ([x, y]) =>
      new Promise((resolve) => {
        const row = document.elementFromPoint(x, y)
        const send = (type) => row.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y }))
        send('pointerdown')
        // Past the start of a hold, which the panel's first sight says, and let go at once.
        new MutationObserver((_, watcher) => {
          if (!document.querySelector('.is-peeking')) return
          watcher.disconnect()
          send('pointerup')
          row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
          resolve()
        }).observe(document.querySelector('.peek-list'), { attributes: true })
      }),
    [220, rows[1].y]
  )
  await sheet(rows[1].name)
  await page.locator('[data-player] .row').first().focus()
  await page.keyboard.press('Enter')
  await sheet(rows[0].name)

  // A finger that moves first scrolls, and no panel comes however long it stays.
  await touch.land([220, rows[1].y])
  await touch.to([222, rows[1].y - 90], { steps: 9 })
  await page.waitForFunction(() => window.scrollY > 30)
  await page.waitForTimeout(450)
  assert.equal(await page.locator(OPEN).count(), 0, 'scrolling is no hold')
  await touch.lift()
  await page.waitForTimeout(300)
  await page.evaluate(() => window.scrollTo(0, 0))

  // A second finger, a call, a turned phone and another tab end it, and open nothing.
  for (const [what, finish] of [
    ['a second finger', () => touch.land([120, rows[1].y], 2)],
    ['a call', () => touch.cancel()],
    ['turning the phone', () => page.evaluate(() => window.dispatchEvent(new Event('resize')))],
    ['leaving for another tab', () => page.keyboard.press('1')]
  ]) {
    await touch.land([220, rows[0].y])
    await page.locator(OPEN).waitFor()
    await finish()
    await closed(what)
    await touch.cancel()
  }
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.sheet-layer').count(), 0)
  await page.keyboard.press('2')
  await page.locator('.peek-list').waitFor()

  // The phone's own menu stays away from a hold, and only from that.
  const menu = () =>
    page.locator('[data-player] .row').first().evaluate((row) => !row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  assert.equal(await menu(), false)
  await touch.land([220, rows[0].y])
  await page.locator(OPEN).waitFor()
  assert.equal(await menu(), true)

  // New data in the middle: the player under the finger left, and the next one is there.
  for (const league of data.leagues) for (const side of [league, ...league.teams]) side.roster = side.roster.filter((player) => player.name !== rows[0].name)
  const loaded = page.waitForResponse('**/data/dashboard.json*')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await loaded
  await page.waitForFunction((name) => ![...document.querySelectorAll('[data-player] .name')].some((node) => node.textContent === name), rows[0].name)
  const first = await page.locator('[data-player] .name').first().innerText()
  await shows(page, first)
  await touch.lift()
  await closed('letting go after new data')
  await context.close()

  // Pointed out once, and not again. Without a season there is no empty chart.
  {
    const bare = dashboard()
    for (const player of bare.leagues[0].roster) Object.assign(player, { gameLog: null, projected: null, seasonProjected: null, opponentDefense: null, injuryNote: null })
    const { context, page } = await open(browser, bare, { errors, reducedMotion: 'reduce' })
    await page.keyboard.press('2')
    const words = page.locator('.toast', { hasText: 'Hold a player' })
    await words.waitFor()
    await words.waitFor({ state: 'detached', timeout: 15000 })
    await page.reload()
    await page.locator('.peek-list').waitFor()
    await page.waitForTimeout(1800)
    assert.equal(await words.count(), 0)
    const box = await page.locator('[data-player]').first().boundingBox()
    await page.mouse.move(box.x + 200, box.y + 20)
    await page.mouse.down()
    await page.locator(OPEN).waitFor()
    await page.locator('.peek-foot', { hasText: /^No games yet this season$/ }).first().waitFor()
    assert.equal(await page.locator('.peek-plot').count(), 0)
    await page.mouse.up()
    await page.locator(OPEN).waitFor({ state: 'hidden' })
    await context.close()
  }

  assert.deepEqual(errors, [])
}
