import test from 'node:test'
import assert from 'node:assert/strict'
import { runRefresh } from './helpers/pipeline.mjs'

// What the refresh makes of services that answer with an error, with gaps or with
// old data: the rest of the dashboard has to stand.

/** Code for runRefresh that answers some requests itself. A body returning nothing leaves the mock's answer. */
const answer = (body) => `
  const mocked = globalThis.fetch
  const json = (value) => new Response(JSON.stringify(value))
  const change = async (args, edit) => {
    const value = await (await mocked(...args)).json()
    edit(value)
    return json(value)
  }
  globalThis.fetch = async (...args) => {
    const url = String(args[0])
    ${body}
    return mocked(...args)
  }`
const ids = (data) => data.leagues.map((league) => league.id)

test('one Sleeper league that fails leaves the others standing', () => {
  const { status, data, log } = runRefresh({
    patch: answer(`
      if (url.includes('/leagues/nfl/')) return json([{ league_id: 'L0', name: 'Broken' }, { league_id: 'L1' }])
      if (url.includes('/league/L0')) return new Response('<html>Bad gateway</html>', { status: 502 })`)
  })
  assert.equal(status, 0, log)
  assert.deepEqual(ids(data), ['sleeper:L1', 'espn:123'])
  assert.deepEqual(data.problems, ['Sleeper Broken: Sleeper league L0 returned HTTP 502'])
})

test('a Sleeper team without an owner, players or a lineup does not cost the league', () => {
  const { data, log } = runRefresh({
    patch: answer(`
      if (url.endsWith('/league/L1/rosters')) {
        return change(args, (rosters) => Object.assign(rosters[2], { owner_id: null, players: null, starters: null, settings: null }))
      }`)
  })
  assert.deepEqual(data.problems, [], log)
  assert.deepEqual(ids(data), ['sleeper:L1', 'espn:123'])
  assert.deepEqual(data.leagues[0].teams[2].roster, [])
})

test("ESPN's numbers from last season are never taken for this season's", () => {
  const { data } = runRefresh({
    patch: answer(`
      const before = (player) => {
        for (const stat of player.stats) stat.seasonId = 2026
        player.stats.unshift(
          { seasonId: 2025, statSourceId: 1, scoringPeriodId: 0, appliedTotal: 999 },
          { seasonId: 2025, statSourceId: 1, scoringPeriodId: 9, appliedTotal: 88 },
          { seasonId: 2025, statSourceId: 0, scoringPeriodId: 9, appliedTotal: 77 }
        )
      }
      if (url.includes('kona_player_info')) return change(args, (pool) => pool.players.forEach((entry) => before(entry.player)))
      if (url.includes('view=mRoster')) {
        return change(args, (league) => league.teams.forEach((team) => team.roster.entries.forEach((entry) => before(entry.playerPoolEntry.player))))
      }`)
  })
  const espn = data.leagues[1]
  const numbers = (list, name) => {
    const { projected, seasonProjected, points } = list.find((player) => player.name === name)
    return [projected, seasonProjected, points]
  }
  assert.deepEqual(numbers(espn.roster, 'Josh Allen'), [22.5, 380, null])
  assert.deepEqual(numbers(espn.teams[1].roster, 'Lamar Jackson'), [27, 400, null])
  assert.deepEqual(numbers(espn.waivers, 'Bo Nix'), [17, 280, undefined])
})

test("a waiver column from an earlier week is not this week's advice", () => {
  const column = (published) => runRefresh({
    patch: answer(`
      if (url.includes('rotowire.com/rss')) {
        return new Response('<rss><item><title>Waiver wire pickups</title><link>https://rw.example/waivers</link><pubDate>${published}</pubDate></item></rss>')
      }`)
  }).data.leagues.map((league) => league.consensus.length)
  assert.deepEqual(column('Tue, 13 Oct 2026 12:00:00 GMT'), [0, 0])
  assert.deepEqual(column('Wed, 28 Oct 2026 12:00:00 GMT'), [2, 2])
})

test('waiver columns that hang are waited for together, not one after another', () => {
  const { status, log } = runRefresh({
    patch: answer(`
      if (url.includes('rotowire.com/rss')) {
        const items = Array.from({ length: 6 }, (_, i) => '<item><title>Waiver wire, part ' + i + '</title><link>https://slow.example/' + i + '</link></item>')
        return new Response('<rss>' + items.join('') + '</rss>')
      }
      if (url.includes('slow.example')) {
        globalThis.waiting = (globalThis.waiting || 0) + 1
        await new Promise((resolve) => setTimeout(resolve, 100))
        console.log('Waiting for ' + globalThis.waiting)
        globalThis.waiting--
        return new Response('', { status: 503 })
      }`)
  })
  assert.equal(status, 0, log)
  assert.match(log, /Waiting for 6\n/)
})

test('What changed survives one failed try at the published copy', () => {
  const change = { key: 'x', leagueId: 'espn:123', name: 'Josh Allen', severity: 2, starter: true, detectedAt: '2026-11-03T10:00:00.000Z' }
  const { data, log } = runRefresh({
    env: { GITHUB_REPOSITORY: 'someone/desk' },
    patch: answer(`
      if (url.startsWith('https://someone.github.io/desk/data/')) {
        globalThis.tries = (globalThis.tries || 0) + 1
        return globalThis.tries === 1 ? new Response('', { status: 503 }) : json({ leagues: [], changes: [${JSON.stringify(change)}] })
      }`)
  })
  assert.deepEqual(data.changes, [{ ...change, isNew: false }], log)
})

test('when no league loads the last good copy stays', () => {
  const good = runRefresh()
  const bad = runRefresh({
    dir: good.dir,
    now: '2026-11-03T17:00:00Z',
    patch: answer(`if (url.includes('/user/') || url.includes('leagues/123')) return new Response('', { status: 403 })`)
  })
  assert.equal(bad.status, 1)
  assert.match(bad.log, /Problem: ESPN 123: .*cookies/)
  assert.deepEqual(bad.data, good.data)
  assert.deepEqual(bad.stamp, good.stamp)
})
