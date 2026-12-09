import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// The NFL schedule panel's weeks and the game day weather, wherever it shows.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const { context, page } = await open(browser, data, { errors })

  // Today flags the starter in bad weather, and his sheet has the forecast.
  const alert = page.locator('#today-lineup').locator('xpath=ancestor::section[1]').locator('.row', { hasText: 'Bad weather' })
  assert.equal(await text(alert.locator('.name')), 'Bad weather for Josh Allen')
  await alert.click()
  const sheet = page.getByRole('dialog')
  await sheet.waitFor()
  assert.match(await text(sheet.locator('.weather-fact')), /^Forecast for the game at Bank of America Stadium: 46°F, feels like 38°F, rain \(85% chance\), wind 22 mph with gusts to 34\./)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(650)

  // The panel opens on this week, and the arrows step through the rest.
  await page.locator('.schedule-tab').click()
  const panel = page.getByRole('dialog')
  await panel.waitFor()
  await page.waitForTimeout(600)
  const label = panel.locator('.week-step-label')
  assert.match(await text(label), /^Week 9 This week · Nov 5 – 9$/)
  assert.equal(await panel.locator('.schedule-list > li').count(), 15)
  const bills = panel.locator('.schedule-list > li').filter({ has: page.locator('[title^="Buffalo"]') })
  assert.equal(await text(bills.locator('.weather')), '46° · Rain 85% · Wind 22 mph, gusts 34')
  assert.equal(await bills.locator('.weather').getAttribute('data-impact'), 'high')
  assert.match(await text(panel.locator('.schedule-foot')), /^Weather from Open-Meteo/)
  await panel.getByRole('button', { name: 'Next week' }).click()
  assert.match(await text(label), /^Week 10 Next week · Nov 12 – 16$/)
  assert.equal(await panel.locator('.game-next').count(), 0)
  await panel.getByRole('button', { name: 'Next week' }).click()
  assert.match(await text(label), /^Week 11 In 2 weeks/)
  assert.equal(await panel.getByRole('button', { name: 'Next week' }).isDisabled(), true)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(700)
  await page.locator('.schedule-tab').click()
  assert.match(await text(page.getByRole('dialog').locator('.week-step-label')), /^Week 9/, 'it opens on this week again')

  await context.close()
  assert.deepEqual(errors, [])
}
