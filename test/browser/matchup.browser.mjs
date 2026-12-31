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
  await page.locator('.league-chip').nth(1).click()
  await page.locator('.matchup', { hasText: espn.name }).waitFor()
  // Six starters with ten points, a kicker still to play for nine, and one on bye.
  assert.match(await text(page.locator('.matchup-side').first()), /60\.0 Proj 69\.0 · 1 to play$/)
  await page.locator('.matchup').click()
  assert.match(await text(page.locator('.h2h-list li', { hasText: 'J. Chase' })), /^J\. Chase CIN · Played 0\.0 proj 0\.0/)
  await context.close()
  assert.deepEqual(errors, [])
}
