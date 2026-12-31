import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { diffRuns } from '../scripts/lib/history.mjs'
import { applyGameDayInjuries, fetchInjuries } from '../scripts/lib/news.mjs'
import { runRefresh } from './helpers/pipeline.mjs'

test('a feed record is tied to its player by id, page link or headshot', async (t) => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  const records = [
    { status: 'Out', athlete: { id: '1' } },
    { status: 'Injured Reserve', athlete: { links: [{ href: 'https://www.espn.com/nfl/player/_/id/2/a-b' }] } },
    { status: 'Doubtful', athlete: { headshot: { href: 'https://a.espncdn.com/i/headshots/nfl/players/full/3.png' } } },
    { status: 'Out', athlete: { displayName: 'Nobody' } }
  ]
  globalThis.fetch = async () => new Response(JSON.stringify({ injuries: [{ injuries: records }] }))
  assert.deepEqual([...(await fetchInjuries())].map(([id, entry]) => [id, entry.status]), [['1', 'OUT'], ['2', 'IR'], ['3', 'DOUBTFUL']])
})

test('near kickoff the worse designation wins, and otherwise Sleeper keeps its own', () => {
  const kickoff = Date.parse('2026-11-08T18:00:00Z')
  const schedule = new Map([['BUF', { kickoffISO: '2026-11-08T18:00:00Z' }]])
  const tagged = (own, feed, hours, team = 'BUF') => {
    const players = { 1: { espn_id: 9, team, injury_status: own } }
    applyGameDayInjuries(players, new Map(feed === undefined ? [] : [['9', { status: feed }]]), schedule, kickoff - hours * 3600e3)
    return players[1].injury_status
  }
  assert.equal(tagged('Questionable', 'OUT', 1), 'OUT', 'ruled out before kickoff')
  assert.equal(tagged('Questionable', 'OUT', -3), 'OUT', 'still out once the game is on')
  assert.equal(tagged('Questionable', 'OUT', 120), 'Questionable', "last week's Out, read on a Tuesday")
  assert.equal(tagged('Questionable', 'OUT', 1, 'PIT'), 'Questionable', 'no game this week')
  assert.equal(tagged('Out', 'QUESTIONABLE', 1), 'Out', 'the feed never lowers a tag')
  assert.equal(tagged('Out', null, 1), 'Out', 'active on ESPN')
  assert.equal(tagged('Out', undefined, 1), 'Out', 'not in the feed, or the feed is down')
  assert.equal(tagged(null, 'OUT', 1), null, 'no tag of its own is filled in later, marked as the feed\'s')
})

test('a tag that rules a player out is never news of getting healthier', () => {
  const run = (injuryStatus) => ({ leagues: [{ id: 'a', name: 'League', roster: [{ playerId: '1', name: 'Player', injuryStatus }] }] })
  const change = (from, to) => diffRuns(run(from), run(to)).map((entry) => [entry.kind, entry.severity])
  for (const out of ['OUT', 'IR', 'SUSPENDED', 'PUP', 'NFI', 'COV']) {
    assert.deepEqual(change('QUESTIONABLE', out), [['downgrade', 4]], out)
    assert.deepEqual(change(out, 'QUESTIONABLE'), [['upgrade', 1]], out)
  }
  assert.deepEqual(change('OUT', 'COV'), [], 'still not playing')
})

test('a player ruled out after the daily file was made shows as out on your roster and in every row of the league', () => {
  const now = '2026-11-08T17:30:00Z'
  const first = runRefresh({ now })
  const file = path.join(first.dir, '.cache', 'sleeper-players.json')
  const players = JSON.parse(fs.readFileSync(file, 'utf8'))
  players['1003'].injury_status = 'Questionable'
  fs.writeFileSync(file, JSON.stringify(players))
  const league = runRefresh({ dir: first.dir, now }).data.leagues.find((entry) => entry.platform === 'sleeper')
  const cook = (roster) => roster.find((player) => player.name === 'James Cook').injuryStatus
  assert.equal(cook(league.roster), 'OUT')
  assert.equal(cook(league.teams.find((team) => team.isMine).roster), 'OUT', 'the rows trades and opponents read')
})
