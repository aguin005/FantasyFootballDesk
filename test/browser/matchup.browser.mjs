import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// Late on Sunday of week 9: every game is over but Monday night's.
const LATE = '2026-11-09T04:30:00Z'

/** The dashboard as pulled then, with ten points for everyone who has played. */
function lateSunday() {
  const data = dashboard()
  data.generatedAt = LATE
  for (const league of data.leagues) {
    for (const { roster } of [league, ...league.teams]) {
      for (const player of roster) if (Date.parse(player.game?.kickoffISO) < Date.parse(LATE)) player.points = 10
    }
  }
  return data
}

// The head to head's numbers once games are over.
export default async function run(browser) {
  const errors = []
  const data = lateSunday()
  // ESPN has no score at all for a starter who never took the field.
  const espn = data.leagues.find((league) => league.platform === 'espn')
  espn.roster.find((player) => player.name === "Ja'Marr Chase").points = null
  espn.matchup = { ...espn.matchup, score: 60, opponentScore: 60 }
  const { context, page } = await open(browser, data, { errors, at: LATE })
  await page.getByRole('radio', { name: espn.name }).click()
  await page.locator('.is-front', { hasText: espn.name }).waitFor()
  // Six starters with ten points, a kicker still to play for nine, and one on bye.
  assert.match(await text(page.locator('.is-front .matchup-side').first()), /60\.0 Proj 69\.0 · 1 to play$/)
  await page.locator('.is-front .matchup').click()
  assert.match(await text(page.locator('.h2h-list li', { hasText: 'J. Chase' })), /^J\. Chase CIN · Played 0\.0 proj 0\.0/)
  await context.close()

  // Every game over. Even the closest finish has a winner, and only level is a tie.
  const DONE = '2026-11-10T06:00:00Z'
  for (const [score, line, margin] of [
    [100.32, 'Won by 0.3', '+0.3final'],
    [100.02, 'Won by 0.02', '+0.02final'],
    [99.6, 'Lost by 0.4', '-0.4final'],
    [100, 'Tied', '0.0final']
  ]) {
    const over = dashboard()
    over.generatedAt = DONE
    for (const league of over.leagues) Object.assign(league.matchup, { score, opponentScore: 100 })
    const { context, page } = await open(browser, over, { errors, at: DONE })
    assert.equal(await text(page.locator('.is-front .deck-standing .pill')), 'Final')
    assert.equal(await text(page.locator('.is-front .matchup-foot > span').first()), line)
    await page.locator('.is-front .matchup').click()
    assert.equal((await page.locator('.h2h-margin').textContent()).trim(), margin)
    await context.close()
  }

  // The second week of a playoff round that lasts two, before its games: the first
  // week's points are in both totals, and count toward where this one is headed.
  {
    const second = dashboard()
    const chance = async () => {
      const { context, page } = await open(browser, second, { errors })
      const seen = [await text(page.locator('.is-front .matchup-foot > span').first()), parseInt(await page.locator('.is-front .matchup-chance strong').innerText(), 10)]
      await context.close()
      return seen
    }
    const [even, before] = await chance()
    assert.equal(even, 'Projected to lose by 1.8')
    for (const league of second.leagues) Object.assign(league.matchup, { score: 130, opponentScore: 100 })
    const [ahead, after] = await chance()
    assert.equal(ahead, 'Projected to win by 28.2')
    assert.ok(after > before + 25, `a 30 point lead raises the chance to win: ${before}% to ${after}%`)
  }
  assert.deepEqual(errors, [])
}
