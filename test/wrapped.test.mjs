import test from 'node:test'
import assert from 'node:assert/strict'
import { kickoffWindow, summaryLines, wrappedStory } from '../web/src/lib/wrapped.js'
import { blend, globeLines, radii, ringPath, waves } from '../web/src/lib/contours.js'
import { runRefresh } from './helpers/pipeline.mjs'

// Four teams, a round robin every three weeks. You are team 1.
const ROUND = [[[1, 2], [3, 4]], [[1, 3], [2, 4]], [[1, 4], [2, 3]]]
const names = { 1: 'Mine', 2: 'Twin Peaks', 3: 'Far Off', 4: 'Wild Ones' }

/**
 * A league from a scoring rule: score(team, week, opponent) gives each team's
 * points. The history holds one starter for you, scoring your whole total, so the
 * story's numbers come straight from the rule.
 */
function league(score, weeks = 6, extra = {}) {
  const results = []
  const history = { weeks: [], players: { p1: { name: 'Solo Star', position: 'QB', team: 'BUF', image: null } }, venues: {} }
  for (let week = 1; week <= weeks; week++) {
    for (const [a, b] of ROUND[(week - 1) % 3]) {
      results.push({ week, a, b, aPoints: score(a, week, b), bPoints: score(b, week, a) })
    }
    history.weeks.push({ week, players: [{ playerId: 'p1', starter: true, points: score(1, week, null), kickoffISO: null, venue: null }] })
  }
  return {
    name: 'Test League',
    teamName: 'Mine',
    platform: 'sleeper',
    teams: [1, 2, 3, 4].map((teamId) => ({ teamId, name: names[teamId], isMine: teamId === 1 })),
    results,
    history,
    ...extra
  }
}

test('no story before a week is played', () => {
  assert.equal(wrappedStory({ history: { weeks: [] } }, 2026), null)
  assert.equal(wrappedStory({}, 2026), null)
  assert.equal(wrappedStory(null, 2026), null)
})

test('points: the total, the average, the best week, and where it ranks', () => {
  const scores = { 1: [120, 100, 140], 2: [110, 110, 110], 3: [90, 95, 100], 4: [130, 125, 120] }
  const story = wrappedStory(league((team, week) => scores[team][week - 1], 3), 2026)
  assert.equal(story.season, '2026')
  assert.deepEqual(story.points, { total: 360, average: 120, best: { week: 3, points: 140 }, rank: 2, teams: 4, outscored: 2 })
  assert.deepEqual(story.weekly.map((week) => [week.week, week.points, week.against, week.opponent]), [
    [1, 120, 110, 'Twin Peaks'],
    [2, 100, 95, 'Far Off'],
    [3, 140, 120, 'Wild Ones']
  ])
})

/** One week's roster with kickoffs and stadiums, for the player slides. */
function rosterWeek(week, players) {
  return { week, players: players.map(([playerId, points, starter = true, kickoffISO = null, venue = null, opponent = null]) => ({ playerId, points, starter, kickoffISO, venue, opponent })) }
}

const people = {
  qb: { name: 'Quarter Back', position: 'QB', team: 'BUF', image: null },
  rb: { name: 'Running Back', position: 'RB', team: 'ATL', image: null },
  wr: { name: 'Wide Out', position: 'WR', team: 'CIN', image: null },
  k: { name: 'Kick Er', position: 'K', team: 'DAL', image: null },
  bn: { name: 'Bench Guy', position: 'WR', team: 'GB', image: null }
}
const venues = {
  'Highmark Stadium': { stadium: 'Highmark Stadium', city: 'Orchard Park', lat: 42.774, lon: -78.787, roof: 'open' },
  'Paycor Stadium': { stadium: 'Paycor Stadium', city: 'Cincinnati', lat: 39.095, lon: -84.516, roof: 'open' },
  'Wembley Stadium': { stadium: 'Wembley Stadium', city: 'London', lat: 51.556, lon: -0.28, roof: 'open' }
}
// Week 1, 2026: Thursday night, Sunday early, Sunday late, Sunday night.
const THU = '2026-09-11T00:20:00Z'
const SUN_EARLY = '2026-09-13T17:00:00Z'
const SUN_LATE = '2026-09-13T20:25:00Z'
const SUN_NIGHT = '2026-09-14T00:20:00Z'

function playerLeague() {
  const base = league(() => 100, 2)
  base.history = {
    players: people,
    venues,
    weeks: [
      rosterWeek(1, [
        ['qb', 24.5, true, SUN_EARLY, 'Highmark Stadium', 'MIA'],
        ['rb', 0, true, THU, 'Paycor Stadium', 'CIN'],
        ['wr', 18.2, true, SUN_LATE, 'Paycor Stadium', 'CLE'],
        ['k', 9, true, SUN_EARLY, 'Highmark Stadium', 'NYJ'],
        ['bn', 31.4, false, SUN_NIGHT, 'Wembley Stadium', 'JAX']
      ]),
      rosterWeek(2, [
        ['qb', 30.1, true, SUN_NIGHT, 'Highmark Stadium', 'NYJ'],
        ['rb', 12, true, SUN_EARLY, 'Paycor Stadium', 'CIN'],
        ['wr', 7.5, true, SUN_EARLY, 'Wembley Stadium', 'JAX'],
        ['k', 11, true, SUN_LATE, 'Paycor Stadium', 'CIN'],
        ['bn', 4, false, SUN_EARLY, 'Highmark Stadium', 'MIA']
      ])
    ]
  }
  return base
}

test('top players count only the weeks they started for you', () => {
  const story = wrappedStory(playerLeague(), 2026)
  assert.deepEqual(story.topPlayers.map((player) => [player.name, player.points, player.starts, player.average]), [
    ['Quarter Back', 54.6, 2, 27.3],
    ['Wide Out', 25.7, 2, 12.8],
    ['Kick Er', 20, 2, 10],
    ['Running Back', 12, 2, 6]
  ])
  assert.deepEqual(story.topPlayers[0].best, { week: 2, points: 30.1, opponent: 'NYJ' })
  assert.ok(Math.abs(story.topPlayers.reduce((sum, player) => sum + player.share, 0) - 1) < 1e-9)
  assert.deepEqual(story.topGames.map((game) => [game.name, game.week, game.points, game.opponent, game.city]), [
    ['Quarter Back', 2, 30.1, 'NYJ', 'Orchard Park'],
    ['Quarter Back', 1, 24.5, 'MIA', 'Orchard Park'],
    ['Wide Out', 1, 18.2, 'CLE', 'Cincinnati'],
    ['Running Back', 2, 12, 'CIN', 'Cincinnati'],
    ['Kick Er', 2, 11, 'CIN', 'Cincinnati']
  ])
})

test('the opening drive is the first starter to score in week 1', () => {
  const story = wrappedStory(playerLeague(), 2026)
  // The running back kicked off first, on Thursday, but scored nothing.
  assert.equal(story.opener.name, 'Quarter Back', 'the bigger score takes the 1 PM tie')
  assert.deepEqual([story.opener.week, story.opener.points, story.opener.window, story.opener.opponent], [1, 24.5, 'early', 'MIA'])
})

test('kickoff windows read the Eastern clock, on both sides of the clock change', () => {
  assert.equal(kickoffWindow(THU), 'thursday')
  assert.equal(kickoffWindow('2026-10-11T13:30:00Z'), 'morning', 'London, 9:30 AM Eastern')
  assert.equal(kickoffWindow(SUN_EARLY), 'early')
  assert.equal(kickoffWindow('2026-12-06T18:00:00Z'), 'early', '1 PM Eastern in December is 18:00 UTC')
  assert.equal(kickoffWindow(SUN_LATE), 'late')
  assert.equal(kickoffWindow('2026-12-06T21:25:00Z'), 'late')
  assert.equal(kickoffWindow(SUN_NIGHT), 'night', 'Sunday 8:20 PM Eastern is Monday in UTC')
  assert.equal(kickoffWindow('2026-12-08T01:15:00Z'), 'monday')
  assert.equal(kickoffWindow('2026-12-19T21:30:00Z'), 'other', 'a Saturday game')
  assert.equal(kickoffWindow(null), null)
})

test('when you scored: points by window, biggest first', () => {
  const story = wrappedStory(playerLeague(), 2026)
  assert.deepEqual(story.windows.map((window) => [window.key, window.points]), [
    ['early', 53],
    ['night', 30.1],
    ['late', 29.2]
  ])
  assert.ok(Math.abs(story.windows.reduce((sum, window) => sum + window.share, 0) - 1) < 1e-9)
})

test('home field is the stadium your starters scored the most at', () => {
  const home = wrappedStory(playerLeague(), 2026).homeField
  assert.deepEqual([home.stadium, home.city, home.points, home.games, home.stadiums], ['Highmark Stadium', 'Orchard Park', 63.6, 3, 3])
  assert.deepEqual(home.players, ['Quarter Back', 'Kick Er'])
  assert.deepEqual([home.lat, home.lon], [42.774, -78.787])
})

test('the bench: every point left there, and the one that hurt most', () => {
  const { bench } = wrappedStory(playerLeague(), 2026)
  assert.equal(bench.total, 35.4)
  assert.deepEqual([bench.best.name, bench.best.week, bench.best.points], ['Bench Guy', 1, 31.4])
  const story = wrappedStory(league(() => 100, 2), 2026)
  assert.equal(story.bench, null, 'no bench players on file')
})

test('trading cards: gold, then holo, then chrome', () => {
  const { cards } = wrappedStory(playerLeague(), 2026)
  assert.deepEqual(cards.map((card) => [card.name, card.number, card.finish, card.booms, card.steady]), [
    ['Quarter Back', 1, 'gold', 2, 2],
    ['Wide Out', 2, 'holo', 0, 1],
    ['Kick Er', 3, 'holo', 0, 1],
    ['Running Back', 4, 'chrome', 0, 1]
  ])
})

test('your fantasy twin moves with you week to week', () => {
  // Team 2 rises and falls with you, close by. Team 4 mirrors you. Team 3 is far off.
  const mine = [100, 140, 90, 150, 95, 135]
  const score = (team, week) => {
    const own = mine[week - 1]
    return team === 1 ? own : team === 2 ? own - 6 : team === 3 ? 60 : 240 - own
  }
  const { twin } = wrappedStory(league(score), 2026)
  assert.equal(twin.name, 'Twin Peaks')
  assert.deepEqual([twin.inStep, twin.weeks, twin.meetings, twin.won], [6, 6, 2, 2])
  assert.ok(twin.match > 0.9, `${twin.match}`)
  assert.deepEqual([twin.yourAverage, twin.theirAverage], [118.3, 112.3])
})

test('your season, the movie', () => {
  const movie = (score, weeks) => wrappedStory(league(score, weeks), 2026).movie
  // Most points and winning nearly every week.
  assert.equal(movie((team) => (team === 1 ? 150 : 100)).key, 'blockbuster')
  // Most points, every game lost: the opponents always peak against you.
  const heartbreaker = movie((team, week, opponent) => (team === 1 ? 130 : opponent === 1 ? 140 : 90))
  assert.equal(heartbreaker.key, 'heartbreaker')
  assert.equal(heartbreaker.reason, '1st in points, 4th in the standings.')
  // Fewest points, every game won.
  assert.equal(movie((team, week, opponent) => (team === 1 ? 100 : opponent === 1 ? 95 : 130)).key, 'heist')
  // 1-3 to start, then four straight wins.
  const comeback = movie((team, week, opponent) => {
    if (team === 1) return week <= 4 ? (week === 2 ? 125 : 90) : 125
    return opponent === 1 ? 110 : 120 + team
  }, 8)
  assert.equal(comeback.key, 'comeback')
  assert.equal(comeback.reason, '1-3 after four weeks, 4-0 since.')
  // Every game within five points, wins and losses taking turns.
  const thriller = movie((team, week, opponent) => (team === 1 ? 110 : opponent === 1 ? (week % 2 ? 105 : 115) : 110))
  assert.equal(thriller.key, 'thriller')
  // The same score every week while the league swings, and the reverse. The
  // other teams score far from you, so no game is close.
  const swing = (team, week) => (team === 3 ? 160 : 20) + (week % 2 ? 1 : -1) * (team === 3 ? 25 : 5)
  assert.equal(movie((team, week) => (team === 1 ? 110 : swing(team, week))).key, 'slowburn')
  assert.equal(movie((team, week) => (team === 1 ? (week % 2 ? 60 : 160) : swing(team, week))).key, 'rollercoaster')
  // Every movie has its words and its stars.
  assert.equal(heartbreaker.title, 'The Heartbreaker')
  assert.equal(heartbreaker.starring, 'Solo Star')
  assert.equal(heartbreaker.record, '0-6')
})

test('the summary card lines', () => {
  const story = wrappedStory(playerLeague(), 2026)
  assert.deepEqual(summaryLines(story).map(([label]) => label), ['Top player', 'Top game', 'Points', 'Your movie', 'Fantasy twin', 'Home field'])
  assert.deepEqual(summaryLines(story)[1], ['Top game', 'Quarter Back, 30.1'])
})

test('contours: closed, repeatable rings that widen outward', () => {
  const list = waves([100, 120, 90, 130], 'seed')
  assert.deepEqual(list, waves([100, 120, 90, 130], 'seed'), 'the same seed draws the same rings')
  assert.notDeepEqual(list, waves([100, 120, 90, 130], 'other'))
  const path = ringPath(200, 200, 80, list, 1.5, 0.5)
  assert.match(path, /^M[\d.]+ [\d.]+(C[\d. ]+)+Z$/)
  assert.equal(path, ringPath(200, 200, 80, list, 1.5, 0.5))
  assert.notEqual(path, ringPath(200, 200, 80, list, 2, 0.5), 'time moves the ripple')
  const sizes = radii(6, 10, 300)
  assert.deepEqual([sizes[0], sizes.at(-1)], [10, 300])
  assert.ok(sizes.every((size, index) => index === 0 || size > sizes[index - 1]))
  assert.equal(blend(['#000000', '#ffffff'], 0), 'rgb(0 0 0)')
  assert.equal(blend(['#000000', '#ffffff'], 1), 'rgb(255 255 255)')
  assert.equal(blend(['#000000', '#ffffff'], 0.5), 'rgb(128 128 128)')
})

test('the globe turns to the place, with its pin on the near side', () => {
  const { pin, lines, center, radius } = globeLines(42.774, -78.787)
  assert.ok(pin.visible)
  assert.ok(Math.abs(pin.x - center) < 1, 'the pin sits on the middle meridian')
  assert.ok(pin.y > center && pin.y < center + radius, 'just below the middle')
  assert.ok(lines.length > 20)
  assert.equal(globeLines(-37.82, 144.983).pin.visible, true, 'the far side of the world turns too')
})

test('the refresh ships a season history for both platforms', () => {
  const { data, status, log } = runRefresh()
  assert.equal(status, 0, log)
  for (const entry of data.leagues) {
    const history = entry.history
    assert.deepEqual(history.weeks.map((week) => week.week), [1, 2, 3, 4, 5, 6, 7, 8])
    assert.ok(history.weeks.every((week) => week.players.filter((player) => player.starter).length === 9))
    const allen = Object.entries(history.players).find(([, player]) => player.name === 'Josh Allen')
    assert.ok(allen, 'players are listed once with their names')
    const weekOne = history.weeks[0].players.find((player) => player.playerId === allen[0])
    assert.deepEqual([weekOne.points, weekOne.starter, weekOne.opponent], [24, true, 'CAR'])
    assert.equal(history.venues[weekOne.venue].city, 'Charlotte')
    const chase = Object.entries(history.players).find(([, player]) => player.name === "Ja'Marr Chase")[0]
    const abroad = history.weeks[2].players.find((player) => player.playerId === chase)
    assert.equal(history.venues[abroad.venue].city, 'London', "week 3's game abroad")
    const story = wrappedStory(entry, data.season)
    assert.equal(story.weeks, 8)
    assert.equal(story.topPlayers[0].name, 'Josh Allen')
  }
})
