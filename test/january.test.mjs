import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runRefresh } from './helpers/pipeline.mjs'

// The turn of the year: the last week of the season has no next one, and the
// season's own year is no longer the calendar's.

// Week 8's games again as week 18, on Sunday January 10, and stats for one pick and one starter.
const patch = `
  const mocked = globalThis.fetch
  globalThis.fetch = async (...args) => {
    const url = String(args[0])
    if (url.includes('/stats/nfl/2026/18')) {
      return new Response(JSON.stringify([{ player_id: '5001', stats: { pts_ppr: 12 } }, { player_id: '1006', stats: { pts_ppr: 7 } }]))
    }
    if (!url.includes('games.csv')) return mocked(...args)
    const text = await (await mocked(...args)).text()
    const last = text.split('\\n').filter((row) => row.includes(',REG,8,'))
      .map((row) => row.replace(',REG,8,', ',REG,18,').replace(/,2026-\\d\\d-\\d\\d,/, ',2027-01-10,'))
    return new Response([text, ...last].join('\\n'))
  }`

test('picks from the last week are graded too, once its games are over', () => {
  const pick = { playerId: '15001', statsId: '5001', name: 'Jake Ferguson', position: 'TE', team: 'DAL' }
  const report = (now, state) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'january-test-'))
    fs.mkdirSync(path.join(dir, '.history'))
    const history = { version: 1, season: '2026', leagues: { 'espn:123': { picks: { 18: [pick] }, weeks: {} } } }
    fs.writeFileSync(path.join(dir, '.history', 'picks.json'), JSON.stringify(history))
    const { data, log } = runRefresh({ dir, now, patch, ...state })
    assert.equal(data?.week, 18, log)
    return data.leagues.find((league) => league.id === 'espn:123').pickReport.weeks[0].picks[0].results
  }
  const graded = [{ week: 18, points: 12, starter: { name: 'Pat Freiermuth', points: 7 }, beat: true }]
  assert.deepEqual(report('2027-01-10T20:00:00Z', { week: 18 }), [], 'games are still on')
  assert.deepEqual(report('2027-01-12T16:00:00Z', { week: 18 }), graded, 'Sleeper still says week 18')
  assert.deepEqual(report('2027-01-14T16:00:00Z', { week: 1, env: { MOCK_SEASON_TYPE: 'post' } }), graded, 'the playoffs are on')
})

test('after the season the dashboard stays on its last week, whatever Sleeper counts', () => {
  const week = (now, type, count) => runRefresh({ now, week: count, env: { MOCK_SEASON_TYPE: type }, patch }).data.week
  assert.equal(week('2027-02-20T16:00:00Z', 'off', 1), 18)
  assert.equal(week('2027-01-20T16:00:00Z', 'regular', 1), 18)
  assert.equal(week('2026-08-20T16:00:00Z', 'off', 1), 1, 'before the season it is week 1')
})

test('in January the doctor asks ESPN about the season being played', () => {
  const asked = (options) => runRefresh({ script: 'doctor.mjs', now: '2027-01-05T16:00:00Z', ...options })
    .requests.filter((url) => url.includes('espn')).map((url) => /seasons\/(\d+)/.exec(url)[1])
  assert.deepEqual(asked(), ['2026', '2026'])
  const down = `const mocked = globalThis.fetch
    globalThis.fetch = async (...args) => (String(args[0]).includes('/state/nfl') ? new Response('', { status: 403 }) : mocked(...args))`
  assert.deepEqual(asked({ patch: down }), ['2026', '2026'], 'and works that out itself when Sleeper is down')
})
