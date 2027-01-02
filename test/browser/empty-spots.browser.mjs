import assert from 'node:assert/strict'
import { NOW, dashboard, open, text } from './helpers.mjs'

// Lineup spots nobody is in. Sleeper leagues say which spots a lineup has, and the
// app had called a lineup with holes in it set.
export default async function run(browser) {
  const errors = []
  const data = dashboard()
  const league = data.leagues.find((entry) => entry.platform === 'sleeper')
  const mine = league.teams.find((team) => team.isMine)
  for (const player of [...league.roster, ...mine.roster]) {
    delete player.game?.weather
    if (['James Cook', 'Pat Freiermuth'].includes(player.name)) Object.assign(player, { starter: false, slot: 'BE' })
  }
  const { context, page } = await open(browser, data, { errors })
  const check = page.locator('#today-lineup').locator('xpath=ancestor::section[1]')
  assert.deepEqual(await check.locator('.row').evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim())), [
    'Nobody is in your RB spot Start Chuba Hubbard, 12.5 projected',
    'Nobody is in your TE spot Nobody on your bench can play TE. Check waivers.'
  ])
  assert.equal(await page.locator('.tab-dot').count(), 1)

  // The to-do list and start and sit name the same moves.
  await page.locator('.is-front .matchup').click()
  const items = page.getByRole('dialog').locator('#prep-todo').locator('xpath=ancestor::section[1]').locator('.row')
  assert.match(await text(items.nth(0)), /^Start Chuba Hubbard at RB Nobody is in that spot\. \+\d+%$/)
  assert.equal(await text(items.nth(1)), 'Find a TE Nobody is in that spot, and nobody on your bench can play it.')
  await page.keyboard.press('Escape')
  await page.locator('.sheet-layer').waitFor({ state: 'detached' })
  await check.locator('.row').first().click()
  assert.match(await text(page.locator('main .view').first()), /2 changes to make Part of your lineup is empty\. EMPTY SPOTS RB Empty START (CH )?Chuba Hubbard/i)
  await page.getByRole('button', { name: 'Waivers', exact: true }).first().click()
  assert.equal(await text(page.locator('.chip.is-on')), 'TE')

  // Sleeper says since then that both spots are filled, one by a player the app does
  // not know yet, which is not a hole.
  const starters = league.lineupSlots.map((slot, index) => (slot === 'TE' ? '9999' : slot === 'RB' ? ['1002', '1009'][index - 1] : null))
  const left = league.roster.filter((player) => player.starter && !['RB', 'TE'].includes(player.slot)).map((player) => player.playerId)
  const answer = league.teams.map((team, index) => ({
    roster_id: team.teamId,
    matchup_id: index < 2 ? 1 : 2,
    points: 0,
    players: null,
    players_points: {},
    starters: team.isMine ? starters.map((id) => id || left.shift()) : team.roster.filter((player) => player.starter).map((player) => player.playerId)
  }))
  await page.route(/api\.sleeper\.app/, (route) => route.fulfill({ json: answer, headers: { 'access-control-allow-origin': '*' } }))
  await page.clock.setFixedTime(new Date(Date.parse(NOW) + 60000))
  await page.keyboard.press('1')
  await page.evaluate(async () => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  })
  await check.locator('.all-clear', { hasText: 'Your lineup is set' }).waitFor()
  await page.locator('.is-front .matchup').click()
  assert.match(await text(page.locator('.sheet .section-foot').last()), /^Scores come straight from Sleeper\./, 'not the last refresh, which is older')

  await context.close()
  assert.deepEqual(errors, [])
}
