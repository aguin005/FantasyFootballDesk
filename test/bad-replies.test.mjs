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
