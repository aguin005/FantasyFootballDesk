import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// A player without a game is on bye only when the app knows that. It may also have
// no record of the game, no schedule at all, or no week left to have one in.
export default async function run(browser) {
  const errors = []
  const facts = async (page, row) => {
    await row.click()
    const facts = await text(page.getByRole('dialog').locator('.facts').first())
    await page.keyboard.press('Escape')
    await page.locator('.sheet-layer').waitFor({ state: 'detached' })
    return facts
  }

  // A starter you dropped, and a writers' pick who is not on the waiver board.
  {
    const data = dashboard()
    const [league] = data.leagues
    const dropped = league.roster.find((player) => player.name === 'Rashid Shaheed')
    for (const side of [league, ...league.teams]) side.roster = side.roster.filter((player) => player.playerId !== dropped.playerId)
    const { playerId, name, position, team } = dropped
    data.changes = [
      { key: 'dropped', kind: 'dropped', leagueId: league.id, playerId, name, position, team, starter: true, detail: 'No longer on your roster', detectedAt: data.generatedAt }
    ]
    league.consensus.push({ playerId: '9999', name: 'Sample Receiver', position: 'WR', team: 'SEA', image: null, sources: ['An outlet'], count: 1, modelRank: null })
    const { context, page } = await open(browser, data, { errors })
    assert.equal(await facts(page, page.locator('.row', { hasText: name })), 'Bye in week 11 Free agent in this league')
    await page.keyboard.press('4')
    assert.equal(await facts(page, page.locator('.row', { hasText: 'Sample Receiver' })), 'Bye in week 11 Free agent in this league')
    await context.close()
  }

  // Week 18 has no week after it, so no defense has a bye then.
  {
    const data = dashboard()
    data.week = 18
    for (const league of data.leagues) for (const player of [...league.roster, ...league.waivers]) if (player.position === 'DEF') player.nextGame = null
    const { context, page } = await open(browser, data, { errors })
    await page.keyboard.press('4')
    await page.locator('.chip', { hasText: 'DEF' }).click()
    const board = page.locator('#stream-board').locator('xpath=ancestor::section[1]')
    assert.match(await text(board), /Projected 8\.5 points/)
    assert.doesNotMatch(await text(board), /next week/)
    assert.doesNotMatch(await facts(page, board.locator('.row').first()), /next week/)
    await context.close()
  }

  // The NFL schedule did not load.
  {
    const data = dashboard()
    for (const league of data.leagues) for (const player of [league, ...league.teams].flatMap((entry) => entry.roster).concat(league.waivers)) {
      player.game = null
      if (player.nextGame) player.nextGame = null
    }
    const { context, page } = await open(browser, data, { errors })
    await page.keyboard.press('2')
    assert.match(await text(page.locator('main .row').first()), /Josh Allen BUF Soft/)
    assert.match(await facts(page, page.locator('main .row').first()), /^The NFL schedule did not load on the last refresh/)
    await page.keyboard.press('4')
    assert.doesNotMatch(await text(page.locator('main')), /Bye/)
    await page.keyboard.press('1')
    await page.locator('.is-front .matchup').click()
    assert.doesNotMatch(await text(page.locator('.h2h-list')), /Bye/)
    await context.close()
  }

  // A starter who was released has no team, which is not a bye either.
  {
    const data = dashboard()
    const starter = data.leagues[0].roster.find((player) => player.name === 'Pat Freiermuth')
    starter.team = 'FA'
    const { context, page } = await open(browser, data, { errors })
    await page.locator('.is-front .matchup').click()
    assert.match(await text(page.locator('.h2h-list li', { hasText: 'Freiermuth' })), /FA · No NFL team/)
    await context.close()
  }

  // A questionable starter on bye is one alert, not two, and none at all once the
  // week's last game has kicked off, when nobody can cover for him.
  {
    const data = dashboard()
    data.leagues[0].roster.find((player) => player.name === 'Pat Freiermuth').injuryStatus = 'QUESTIONABLE'
    const before = await open(browser, data, { errors })
    const alerts = before.page.locator('#today-lineup').locator('xpath=ancestor::section[1]').locator('.row', { hasText: 'Freiermuth' })
    assert.deepEqual(await alerts.locator('.name').allInnerTexts(), ['Pat Freiermuth is on bye'])
    await before.context.close()

    data.generatedAt = '2026-11-10T02:00:00Z'
    const after = await open(browser, data, { errors, at: data.generatedAt })
    await after.page.locator('.all-clear', { hasText: 'Every game has kicked off' }).waitFor()
    assert.equal(await after.page.locator('.tab-dot').count(), 0)
    await after.context.close()
  }

  assert.deepEqual(errors, [])
}
