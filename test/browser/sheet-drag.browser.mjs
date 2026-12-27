import assert from 'node:assert/strict'
import { dashboard, open } from './helpers.mjs'

// Dragging a sheet by its grip, with real touches. A drag past 110 px closes it.
// So does a quick flick, so every drag here is held a moment before it ends.
const HOLD = 250
export default async function run(browser) {
  const errors = []
  const { context, page } = await open(browser, dashboard(), { errors, reducedMotion: 'reduce' })
  const client = await context.newCDPSession(page)
  const layer = page.locator('.sheet-layer')

  for (const [name, opener, axis] of [
    ['bottom sheet', '[class*="matchup"]', 'y'],
    ['side panel', '.schedule-tab', 'x']
  ]) {
    const start = async () => {
      await page.locator(opener).first().click()
      await page.locator('.sheet-layer.is-open').waitFor()
      await movedTo(0)
      const box = await page.locator('.sheet-grip').boundingBox()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const touch = (type, from, moved = 0) =>
      client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: /End|Cancel/.test(type) ? [] : [{ ...from, [axis]: from[axis] + moved }]
      })
    /** Waits until the sheet is drawn this far from its open position. */
    const movedTo = (moved) =>
      page.waitForFunction(
        ([axis, moved]) => {
          const { m41, m42 } = new DOMMatrix(getComputedStyle(document.querySelector('.sheet')).transform)
          return m41 === (axis === 'x' ? moved : 0) && m42 === (axis === 'y' ? moved : 0)
        },
        [axis, moved]
      )

    // The sheet follows the finger, and nothing inside it is handed the distance,
    // which would restyle every element in there on each move.
    const from = await start()
    await touch('touchStart', from)
    for (const moved of [20, 60, 100]) {
      await touch('touchMove', from, moved)
      await movedTo(moved)
      const inside = await page.locator('.sheet *').evaluateAll((nodes) => [
        ...new Set(nodes.map((node) => getComputedStyle(node).getPropertyValue('--drag')))
      ])
      assert.deepEqual(inside, ['0px'], `${name}: its content does not inherit the distance`)
    }

    // Dragged back above where it started, it stays put. Let go or cancelled short
    // of the distance, it goes back.
    await touch('touchMove', from, -30)
    await movedTo(0)
    await touch('touchMove', from, 100)
    await movedTo(100)
    await page.waitForTimeout(HOLD)
    await touch('touchEnd')
    await movedTo(0)
    await touch('touchStart', from)
    await touch('touchMove', from, 40)
    await movedTo(40)
    await page.waitForTimeout(HOLD)
    await touch('touchCancel')
    await movedTo(0)
    assert.equal(await page.locator('.sheet-layer.is-open').count(), 1, `${name}: still open after short drags`)

    // Past the distance it closes.
    await touch('touchStart', from)
    await touch('touchMove', from, 130)
    await movedTo(130)
    await page.waitForTimeout(HOLD)
    await touch('touchEnd')
    await layer.waitFor({ state: 'detached' })
  }

  await context.close()
  assert.deepEqual(errors, [])
}
