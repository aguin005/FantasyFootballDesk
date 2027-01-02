import test from 'node:test'
import assert from 'node:assert/strict'
import { matchupReport } from '../web/src/lib/matchup.js'
import { winChance } from '../web/src/lib/prep.js'
import { captions, forecast, layOut, pile, shareAt, timeAt } from '../web/src/lib/forecast.js'

// A made-up week: Thursday to Monday, Eastern time, which is UTC-5 in November 2031.
const THU = '2031-11-07T01:15:00Z'
const ONE = '2031-11-09T18:00:00Z'
const FOUR = '2031-11-09T21:05:00Z'
const FOUR_25 = '2031-11-09T21:25:00Z'
const NIGHT = '2031-11-10T01:20:00Z'
const MON = '2031-11-11T01:15:00Z'
const TUESDAY = '2031-11-04T16:00:00Z'
const HOUR = 60 * 60 * 1000

let id = 0
const player = (kickoffISO, projected = 10, more = {}) => ({
  playerId: `p${++id}`, name: `Player ${id}`, position: 'WR', slot: 'WR', starter: true, projected, points: null,
  game: kickoffISO === null ? null : { kickoffISO, opponent: 'AAA' }, ...more
})
const week = (mine, theirs, asOf = TUESDAY, score = 0, opponentScore = 0) =>
  matchupReport(
    {
      teamName: 'Mine', roster: mine, matchup: { week: 9, opponentTeamId: 2, score, opponentScore },
      teams: [{ teamId: 2, name: 'Theirs', roster: theirs }]
    },
    asOf,
    Date.parse(asOf)
  )
const at = (iso) => Date.parse(iso)

test('the stops are the kickoffs still to come, and close ones share', () => {
  const plan = forecast(week(
    [player(MON), player(ONE), player(THU), player(FOUR)],
    [player(FOUR_25), player(ONE), player(NIGHT)]
  ))
  assert.deepEqual(plan.stops.map(({ kickoff }) => kickoff), [THU, ONE, FOUR, NIGHT, MON].map(at))
  assert.deepEqual(plan.stops.map(({ me, them }) => [me.length, them.length]), [[1, 0], [1, 1], [1, 1], [0, 1], [1, 0]])
  // Time only goes forward: a stop is over at the latest when the next one begins.
  plan.stops.forEach((stop, index) => {
    assert.ok(stop.to > stop.from, 'a stop takes time')
    if (index) assert.ok(stop.from >= plan.stops[index - 1].to, 'and never runs into the next')
  })
})

test('it sets off from the real score and ends on the projections', () => {
  // One of mine played, one in the middle of his game, one tonight.
  const now = new Date(at(ONE) + 95 * 60 * 1000).toISOString()
  const matchup = week(
    [player(THU, 12, { points: 18 }), player(ONE, 10, { points: 6 }), player(NIGHT, 14)],
    [player(ONE, 20, { points: 5 }), player(MON, 11)],
    now, 24, 5
  )
  const plan = forecast(matchup)
  assert.ok(plan.stops[0].live && plan.stops[0].kickoff === null, 'the games going on come first, as Live')

  const start = plan.at(plan.asOf)
  assert.deepEqual([start.me.score, start.them.score], [24, 5], 'the real score')
  assert.deepEqual([start.me.left, start.them.left], [matchup.me.left, matchup.them.left])
  const end = plan.at(at(MON) + 4 * HOUR)
  assert.ok(Math.abs(end.me.score - matchup.me.projection) < 1e-9 && Math.abs(end.them.score - matchup.them.projection) < 1e-9, 'the projected ones')
  assert.deepEqual([end.me.left, end.them.left], [0, 0])
  assert.equal(end.me.score, 24 + 5 + 14, 'half of a live game, and all of the one to come')

  // The chance is the app's own for the same two lineups.
  assert.equal(plan.chanceAt(start), winChance(matchup.me.rows, matchup.them.rows, matchup.me.carried - matchup.them.carried))
  assert.ok([0, 1].includes(Math.round(plan.chanceAt(end) * 1000) / 1000), 'with everything played it is decided')

  // Scores only ever grow on the way.
  let last = start
  for (let time = plan.asOf; time < at(MON) + 4 * HOUR; time += HOUR / 2) {
    const then = plan.at(time)
    assert.ok(then.me.score >= last.me.score && then.them.score >= last.them.score && then.me.left <= last.me.left)
    last = then
  }
})

test('there is nothing to slide without a game to come', () => {
  const played = [player(THU, 10, { points: 9 })]
  assert.equal(forecast(week(played, played, '2031-11-12T16:00:00Z', 9, 9)), null, 'all played')
  assert.equal(forecast(week([player(null)], [player(null)])), null, 'all on bye')
  assert.equal(forecast(null), null, 'no opponent this week')
  assert.equal(forecast(week([], [])), null, 'no lineups yet')
  assert.equal(forecast(week([player(undefined)], [player('')])), null, 'no kickoff times')
  assert.equal(forecast(week([player(ONE, null)], [player(MON, 0)])), null, 'no projections')
})

test('byes, missing projections and missing times do not break it', () => {
  const plan = forecast(week(
    [player(ONE, null), player(null, 15), player(undefined, 9), player(ONE, 10)],
    [player(MON, 0, { projected: undefined }), player(FOUR, 0)]
  ))
  assert.deepEqual(plan.stops.map(({ me, them }) => [me.length, them.length]), [[2, 0], [0, 1], [0, 1]], 'one on bye is not on the track')
  const end = plan.at(at(MON) + 4 * HOUR)
  assert.equal(end.me.score, 10)
  assert.equal(end.me.left, 1, 'one without a time stays to play')
  assert.equal(end.them.score, 0)
  assert.ok(plan.chanceAt(end) > 0 && plan.chanceAt(end) <= 1)
})

test('the moments the lead changes hands', () => {
  // Ahead after the early games, behind after the late ones, and back on Monday.
  const plan = forecast(week([player(ONE, 20), player(MON, 20)], [player(ONE, 5), player(FOUR, 25)]))
  assert.deepEqual(plan.turns.map(({ mine }) => mine), [false, true])
  const [lost, won] = plan.turns
  assert.ok(lost.time > at(FOUR) && lost.time <= at(FOUR) + 4 * HOUR && won.time > at(MON))
  assert.deepEqual(forecast(week([player(ONE, 20)], [player(ONE, 5)])).turns, [], 'no change, no mark')
  assert.deepEqual(forecast(week([player(ONE, 10)], [player(ONE, 10)])).turns, [], 'level all the way')
})

test('a place on the track is a moment, and back', () => {
  const { stops } = forecast(week([player(THU), player(ONE), player(MON)], [player(NIGHT)]))
  const places = layOut(stops, 300)
  assert.equal(places[0].from, 0)
  assert.ok(Math.abs(places.at(-1).to - 1) < 1e-9)
  assert.equal(timeAt(stops, places, 0).time, at(THU))
  assert.equal(timeAt(stops, places, 1).time, stops.at(-1).to)
  let before = 0
  for (let share = 0; share <= 1; share += 0.01) {
    const { time } = timeAt(stops, places, share)
    assert.ok(time >= before, 'forward only')
    before = time
    assert.ok(Math.abs(shareAt(stops, places, time) - share) < 0.02 || stops.some((stop) => stop.to === time || stop.from === time))
  }
})

test('every stop has its room on a narrow track, and a full one counts the rest', () => {
  const many = (kickoff, count) => Array.from({ length: count }, () => player(kickoff))
  for (const width of [220, 300, 700]) {
    for (const sizes of [[1], [9], [14, 1, 1, 1, 1], [3, 3, 3, 3, 3], [1, 20]]) {
      const kickoffs = [THU, ONE, FOUR, NIGHT, MON]
      const { stops } = forecast(week(sizes.flatMap((count, index) => many(kickoffs[index], count)), [player(MON)]))
      const places = layOut(stops, width)
      places.forEach((place, index) => {
        assert.ok(place.to > place.from && place.fits >= 1)
        if (index) assert.ok(Math.abs(place.from - places[index - 1].to) < 1e-9, 'side by side')
        const wide = 36 + (Math.min(place.fits, Math.max(stops[index].me.length, 1)) - 1) * place.step
        assert.ok(wide <= (place.to - place.from) * width + 1 || place.fits === 1, `${wide} px in ${(place.to - place.from) * width}`)
      })
    }
  }
  const rows = many(ONE, 6)
  assert.deepEqual(pile(rows, 6), { shown: rows, more: 0 })
  assert.deepEqual(pile(rows, 4), { shown: rows.slice(0, 3), more: 3 })
  assert.deepEqual(pile(rows, 1), { shown: [], more: 6 })
})

test('captions name the day where it changes and never touch', () => {
  const measure = (text) => text.length * 7
  const { stops } = forecast(week([player(THU), player(ONE), player(FOUR), player(NIGHT), player(MON)], []))
  const wide = captions(stops, layOut(stops, 900), 900, measure, at(TUESDAY)).map(({ text }) => text)
  // In the reader's own time zone, whatever it is: a day only where it is another one.
  const days = stops.map(({ kickoff }) => new Date(kickoff).getDay())
  wide.forEach((text, index) => assert.equal(/^[A-Z][a-z]{2} /.test(text), index === 0 || days[index] !== days[index - 1], text))
  for (const width of [200, 260, 320]) {
    const all = captions(stops, layOut(stops, width), width, measure, at(TUESDAY)).filter(({ text }) => text)
    all.forEach((box, index) => index && assert.ok(box.left >= all[index - 1].right + 7, `${all[index - 1].text} and ${box.text} at ${width}`))
    assert.ok(all.length >= 2, 'some of them stay')
  }
})

test('the days and times are the ones where the phone is', () => {
  const zone = process.env.TZ
  const { stops } = forecast(week([player(ONE), player(MON)], []))
  const read = (name) => {
    process.env.TZ = name
    return captions(stops, layOut(stops, 900), 900, () => 10, at(TUESDAY)).map(({ text }) => text.replace(/\s/g, ' '))
  }
  try {
    assert.deepEqual(read('America/New_York'), ['Sun 1:00 PM', 'Mon 8:15 PM'])
    assert.deepEqual(read('America/Los_Angeles'), ['Sun 10:00 AM', 'Mon 5:15 PM'])
    assert.deepEqual(read('Europe/Berlin'), ['Sun 7:00 PM', 'Tue 2:15 AM'])
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})
