import assert from 'node:assert/strict'
import { NOW, dashboard, open, sealedDashboard, text } from './helpers.mjs'

const PIN = '482913'
const SHOTS = process.env.SHOTS

/** Types a PIN on the keypad, one tap per digit. */
async function tap(page, digits) {
  for (const digit of digits) await page.getByRole('button', { name: digit, exact: true }).click()
}

// The dashboard locked with a PIN: the screen, wrong PINs and the lockout, the
// right PIN, and the device remembering it until it is locked again.
export default async function run(browser) {
  const errors = []
  const { data, stamp } = sealedDashboard(PIN)
  assert.equal(data.sealed, 1, 'the refresh published the file locked')
  assert.equal(JSON.stringify(data).includes('Josh Allen'), false, 'no names readable in the published file')

  {
    const { context, page } = await open(browser, data, { errors, stamp, ready: '.pin' })
    assert.equal(await text(page.locator('.pin-title')), 'ENTER YOUR PIN')
    assert.equal(await page.locator('.large-title').count(), 0)
    assert.equal(await page.locator('body').innerText().then((body) => body.includes('Fourth, Long')), false, 'nothing of the leagues shows')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-screen.png` })

    // A key held down is one digit, not a whole wrong PIN. Held, delete clears them all.
    for (let i = 0; i < 8; i++) await page.keyboard.down('1')
    await page.keyboard.up('1')
    await page.keyboard.press('2')
    await page.locator('.pin-dots[aria-label="2 of 6 digits entered"]').waitFor()
    for (let i = 0; i < 4; i++) await page.keyboard.down('Backspace')
    await page.keyboard.up('Backspace')
    await page.locator('.pin-dots[aria-label="0 of 6 digits entered"]').waitFor()

    // A wrong PIN: the dots shake and clear, and the count of tries shows.
    await tap(page, '111111')
    const message = page.locator('.pin-message')
    await message.filter({ hasText: 'Wrong PIN' }).waitFor()
    assert.equal(await text(message), 'Wrong PIN. 4 more tries before a 5 minute lock.')
    assert.equal(await page.locator('.pin-dots .is-filled').count(), 0)
    assert.match(await page.locator('.pin-dots').getAttribute('class'), /is-wrong/)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-wrong.png` })

    // The keyboard works too. Four more wrong PINs lock the screen for five minutes.
    for (const attempt of ['222222', '333333', '444444', '555555']) {
      await page.keyboard.type(attempt)
      await page.waitForFunction(() => !document.querySelector('.pin-dots.is-checking') && !document.querySelector('.pin-dots .is-filled'))
    }
    await message.filter({ hasText: 'Too many' }).waitFor()
    assert.equal(await text(message), 'Too many wrong PINs. Try again in 5:00.')
    assert.equal(await page.getByRole('button', { name: '4', exact: true }).isDisabled(), true)
    await page.keyboard.type(PIN)
    assert.equal(await page.locator('.pin-dots .is-filled').count(), 0, 'nothing can be entered while locked')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-locked.png` })

    // A reload does not get around it on this device.
    await page.reload()
    await page.locator('.pin').waitFor()
    await message.filter({ hasText: 'Too many' }).waitFor()

    // Five minutes later the PIN can be entered again, and the right one opens the app.
    await page.clock.setFixedTime(new Date(Date.parse(NOW) + 5 * 60 * 1000 + 1000))
    await page.waitForFunction(() => !document.querySelector('.pin-message.is-locked'))
    await tap(page, PIN)
    await page.locator('.large-title').waitFor()
    assert.equal(await text(page.locator('.large-title')), 'TODAY')
    assert.match(await page.locator('.deck-card.is-front').innerText(), /Fourth, Long, and Hopeful/)
    const stored = await page.evaluate(() => ({ key: localStorage.getItem('league-desk:key'), guard: localStorage.getItem('league-desk:pin-guard') }))
    assert.ok(stored.key, 'the key is kept on this device')
    assert.equal(stored.guard, null, 'the right PIN clears the count')
    assert.equal(JSON.stringify(stored).includes(PIN), false, 'the PIN itself is never stored')

    // The next visit opens straight away.
    await page.reload()
    await page.locator('.large-title').waitFor()

    // Locking the device forgets the key and brings the PIN screen back.
    await page.getByRole('button', { name: 'Lock this device' }).click()
    await page.locator('.pin').waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('league-desk:key')), null)
    await context.close()
  }

  // A PIN changed since the device kept its key asks again, and the old PIN no longer opens it.
  {
    const changed = sealedDashboard('000777')
    const { context, page } = await open(browser, data, { errors, stamp, ready: '.pin' })
    await tap(page, PIN)
    await page.locator('.large-title').waitFor()
    await page.unroute('**/data/dashboard.json*')
    await page.route('**/data/dashboard.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(changed.data) }))
    await page.reload()
    await page.locator('.pin').waitFor()
    assert.equal(await page.evaluate(() => localStorage.getItem('league-desk:key')), null, 'the old key is dropped')
    await tap(page, PIN)
    await page.locator('.pin-message', { hasText: 'Wrong PIN' }).waitFor()
    await tap(page, '000777')
    await page.locator('.large-title').waitFor()
    await context.close()
  }

  // Where the key cannot be stored, the PIN lasts for the visit: a refresh does not ask again.
  for (const [storage, broken] of [
    ['full', ['setItem']],
    ['off', ['getItem', 'setItem', 'removeItem']]
  ]) {
    const { context, page } = await open(browser, data, { errors, stamp, ready: '.pin' })
    await context.addInitScript((methods) => {
      for (const method of methods) {
        Storage.prototype[method] = () => {
          throw new DOMException('no storage', 'QuotaExceededError')
        }
      }
    }, broken)
    await page.reload()
    await page.locator('.pin').waitFor()
    await tap(page, PIN)
    await page.locator('.large-title').waitFor()
    await page.getByRole('button', { name: 'Refresh' }).click()
    await page.locator('.toast, .pin').first().waitFor()
    assert.equal(await page.locator('.pin').count(), 0, `storage ${storage}: a refresh keeps the app open`)
    await page.locator('.toast', { hasText: 'Already up to date' }).waitFor()

    // Locking still works, and the next visit asks for the PIN.
    await page.getByRole('button', { name: 'Lock this device' }).click()
    await page.locator('.pin').waitFor()
    const again = page.waitForResponse('**/data/dashboard.json*')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await again
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.large-title').count(), 0, `storage ${storage}: a refresh does not unlock it`)
    await tap(page, PIN)
    await page.locator('.large-title').waitFor()
    await page.reload()
    await page.locator('.pin').waitFor()
    await context.close()
  }

  // Without a PIN set, the dashboard opens as it always did, with no lock button.
  {
    const { context, page } = await open(browser, dashboard(), { errors })
    assert.equal(await page.locator('.pin').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Lock this device' }).count(), 0)
    await context.close()
  }

  assert.deepEqual(errors, [])
}
