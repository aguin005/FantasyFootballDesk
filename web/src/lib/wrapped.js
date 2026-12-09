import { ordinal } from './opponent.js'

/**
 * Your season, wrapped: the story the Wrapped slides tell, worked out from the
 * season history the refresh ships with each league and the league's results.
 *
 * Every number here is your own, read from the weeks already played. Points are
 * your league's scoring, so a player's total is what he scored for you, only in
 * the weeks you started him. Nothing is written by a model: each line is a
 * template filled from the numbers.
 */

// Kickoff windows, read on the Eastern clock the NFL schedules by.
const WINDOWS = [
  { key: 'thursday', label: 'Thursday' },
  { key: 'morning', label: 'Sunday morning' },
  { key: 'early', label: 'Sunday early' },
  { key: 'late', label: 'Sunday late' },
  { key: 'night', label: 'Sunday night' },
  { key: 'monday', label: 'Monday night' },
  { key: 'other', label: 'Other days' }
]

const EASTERN = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: 'numeric',
  hourCycle: 'h23'
})

/** Which window a kickoff falls in, or null without a kickoff time. */
export function kickoffWindow(kickoffISO) {
  const at = Date.parse(kickoffISO)
  if (!Number.isFinite(at)) return null
  const parts = Object.fromEntries(EASTERN.formatToParts(new Date(at)).map((part) => [part.type, part.value]))
  const hour = Number(parts.hour)
  if (parts.weekday === 'Thu') return 'thursday'
  if (parts.weekday === 'Mon') return 'monday'
  if (parts.weekday === 'Sun') return hour < 12 ? 'morning' : hour < 16 ? 'early' : hour < 20 ? 'late' : 'night'
  return 'other'
}

const round1 = (value) => Number(value.toFixed(1))
const sum = (list) => list.reduce((total, value) => total + value, 0)
const mean = (list) => (list.length ? sum(list) / list.length : 0)
const spread = (list) => {
  const average = mean(list)
  return Math.sqrt(mean(list.map((value) => (value - average) ** 2)))
}

/** Each team's score by week from the league's results, keyed by team id. */
function weeklyScores(results) {
  const scores = new Map()
  const add = (team, week, points, opponent, against) => {
    if (!scores.has(team)) scores.set(team, new Map())
    scores.get(team).set(week, { points, opponent, against })
  }
  for (const game of results || []) {
    add(String(game.a), game.week, game.aPoints, String(game.b), game.bPoints)
    add(String(game.b), game.week, game.bPoints, String(game.a), game.aPoints)
  }
  return scores
}

/**
 * The whole story for one league, or null before a week has been played. season
 * is the year, for the title slide.
 */
export function wrappedStory(league, season) {
  const history = league?.history
  const weeks = (history?.weeks || []).filter((week) => week.players?.length)
  if (weeks.length === 0) return null

  const mine = (league.teams || []).find((team) => team.isMine)
  const myId = mine ? String(mine.teamId) : null
  const names = new Map((league.teams || []).map((team) => [String(team.teamId), team.name]))
  const scores = weeklyScores(league.results)
  const myScores = myId ? scores.get(myId) || new Map() : new Map()

  const info = (playerId) => ({ playerId, ...(history.players?.[playerId] || { name: 'Unknown player' }) })
  const starts = weeks.flatMap((week) =>
    week.players.filter((player) => player.starter).map((player) => ({ ...player, week: week.week, points: player.points ?? 0 }))
  )

  // Your score each week: the league's result where there is one, else your starters.
  const weekly = weeks.map((week) => {
    const result = myScores.get(week.week)
    const own = sum(starts.filter((start) => start.week === week.week).map((start) => start.points))
    return {
      week: week.week,
      points: round1(result?.points ?? own),
      against: result?.against ?? null,
      opponent: result ? names.get(result.opponent) || null : null
    }
  })

  const players = topPlayers(starts, info)
  const story = {
    season: String(season || ''),
    league: { name: league.name, teamName: league.teamName, platform: league.platform },
    weeks: weeks.length,
    weekly,
    points: pointsSummary(weekly, scores, myId),
    topPlayers: players.slice(0, 5),
    topGames: topGames(starts, info, history.venues),
    opener: opener(weeks, info),
    windows: windows(starts),
    homeField: homeField(starts, info, history.venues),
    bench: bench(weeks, info),
    twin: twin(scores, myId, names),
    cards: cards(players.slice(0, 5), starts)
  }
  story.movie = movie(story, scores, myId, league)
  return story
}

/** Total, average, best week, and where it ranks among every team's total. */
function pointsSummary(weekly, scores, myId) {
  const total = round1(sum(weekly.map((week) => week.points)))
  const best = weekly.reduce((top, week) => (week.points > top.points ? week : top), weekly[0])
  const totals = [...scores.entries()].map(([team, byWeek]) => ({ team, total: sum([...byWeek.values()].map((week) => week.points)) }))
  const ranked = totals.sort((a, b) => b.total - a.total)
  const rank = myId ? ranked.findIndex((entry) => entry.team === myId) + 1 : 0
  return {
    total,
    average: round1(total / weekly.length),
    best: { week: best.week, points: best.points },
    rank: rank || null,
    teams: ranked.length || null,
    // How many managers you outscored, the way a listening total compares you to others.
    outscored: rank ? ranked.length - rank : null
  }
}

/** Your players by the points they scored while in your lineup. */
function topPlayers(starts, info) {
  const totals = new Map()
  for (const start of starts) {
    const entry = totals.get(start.playerId) || { points: 0, starts: 0, best: null }
    entry.points += start.points
    entry.starts += 1
    if (!entry.best || start.points > entry.best.points) entry.best = { week: start.week, points: start.points, opponent: start.opponent || null }
    totals.set(start.playerId, entry)
  }
  const all = sum([...totals.values()].map((entry) => entry.points)) || 1
  return [...totals.entries()]
    .map(([playerId, entry]) => ({
      ...info(playerId),
      points: round1(entry.points),
      starts: entry.starts,
      average: round1(entry.points / entry.starts),
      best: { ...entry.best, points: round1(entry.best.points) },
      share: entry.points / all
    }))
    .filter((player) => player.points > 0)
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
}

/** The five biggest single games your starters had for you. */
function topGames(starts, info, venues = {}) {
  return [...starts]
    .filter((start) => start.points > 0)
    .sort((a, b) => b.points - a.points || a.week - b.week)
    .slice(0, 5)
    .map((start) => ({
      ...info(start.playerId),
      week: start.week,
      points: round1(start.points),
      opponent: start.opponent || null,
      city: venues[start.venue]?.city || null
    }))
}

/**
 * The first points of your season: in the first week on file, the starter whose
 * game kicked off first and who scored, with the bigger score taking a tie.
 */
function opener(weeks, info) {
  const first = weeks[0]
  const candidates = first.players
    .filter((player) => player.starter && (player.points ?? 0) > 0)
    .sort((a, b) => (Date.parse(a.kickoffISO) || Infinity) - (Date.parse(b.kickoffISO) || Infinity) || b.points - a.points)
  const pick = candidates[0]
  if (!pick) return null
  return { ...info(pick.playerId), week: first.week, points: round1(pick.points), kickoffISO: pick.kickoffISO, window: kickoffWindow(pick.kickoffISO), opponent: pick.opponent || null }
}

/** Your starters' points by kickoff window, biggest first, empty windows left out. */
function windows(starts) {
  const totals = new Map()
  for (const start of starts) {
    const key = kickoffWindow(start.kickoffISO)
    if (!key) continue
    totals.set(key, (totals.get(key) || 0) + start.points)
  }
  const all = sum([...totals.values()]) || 1
  return WINDOWS.filter((window) => totals.get(window.key) > 0)
    .map((window) => ({ ...window, points: round1(totals.get(window.key)), share: totals.get(window.key) / all }))
    .sort((a, b) => b.points - a.points)
}

/** The stadium where your starters scored the most, and who scored there. */
function homeField(starts, info, venues = {}) {
  const totals = new Map()
  for (const start of starts) {
    if (!start.venue || !venues[start.venue]) continue
    const entry = totals.get(start.venue) || { points: 0, games: 0, players: new Map() }
    entry.points += start.points
    entry.games += 1
    entry.players.set(start.playerId, (entry.players.get(start.playerId) || 0) + start.points)
    totals.set(start.venue, entry)
  }
  if (totals.size === 0) return null
  const all = sum([...totals.values()].map((entry) => entry.points)) || 1
  const [key, top] = [...totals.entries()].sort((a, b) => b[1].points - a[1].points)[0]
  const venue = venues[key]
  return {
    stadium: venue.stadium || key,
    city: venue.city || null,
    lat: venue.lat,
    lon: venue.lon,
    roof: venue.roof,
    points: round1(top.points),
    games: top.games,
    share: top.points / all,
    stadiums: totals.size,
    players: [...top.players.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([playerId]) => info(playerId).name)
  }
}

/** Points left on your bench, and the one bench game that hurt the most. */
function bench(weeks, info) {
  const sitting = weeks.flatMap((week) =>
    week.players.filter((player) => !player.starter && (player.points ?? 0) > 0).map((player) => ({ ...player, week: week.week }))
  )
  if (sitting.length === 0) return null
  const best = sitting.reduce((top, player) => (player.points > top.points ? player : top))
  return {
    total: round1(sum(sitting.map((player) => player.points))),
    best: { ...info(best.playerId), week: best.week, points: round1(best.points) }
  }
}

/**
 * The manager whose season moved most like yours. Two things count equally: how
 * close your scores were week by week, and how often you were in step, both
 * above your own average or both below it. Only weeks you both played count.
 */
function twin(scores, myId, names) {
  const mine = myId ? scores.get(myId) : null
  if (!mine || mine.size < 2) return null
  const myWeeks = [...mine.keys()]
  const myAverage = mean([...mine.values()].map((week) => week.points))
  let best = null
  for (const [team, theirs] of scores) {
    if (team === myId) continue
    const shared = myWeeks.filter((week) => theirs.has(week))
    if (shared.length < 2) continue
    const theirAverage = mean([...theirs.values()].map((week) => week.points))
    const gaps = shared.map((week) => Math.abs(mine.get(week).points - theirs.get(week).points))
    const closeness = Math.max(0, 1 - mean(gaps) / (myAverage || 1))
    const inStep = shared.filter(
      (week) => Math.sign(mine.get(week).points - myAverage) === Math.sign(theirs.get(week).points - theirAverage)
    ).length
    const match = (closeness + inStep / shared.length) / 2
    if (!best || match > best.match) {
      const meetings = shared.filter((week) => mine.get(week).opponent === team)
      const won = meetings.filter((week) => mine.get(week).points > mine.get(week).against).length
      best = {
        teamId: team,
        name: names.get(team) || `Team ${team}`,
        match,
        inStep,
        weeks: shared.length,
        yourAverage: round1(myAverage),
        theirAverage: round1(theirAverage),
        meetings: meetings.length,
        won
      }
    }
  }
  return best
}

/**
 * Trading cards for your top players. The leader's card is gold, the next two
 * holographic, the rest chrome, the way a pack hides one rare among commons.
 */
function cards(players, starts) {
  return players.map((player, index) => {
    const games = starts.filter((start) => start.playerId === player.playerId).map((start) => start.points)
    return {
      ...player,
      number: index + 1,
      finish: index === 0 ? 'gold' : index < 3 ? 'holo' : 'chrome',
      booms: games.filter((points) => points >= 20).length,
      // Starts worth 10 or more, the weeks he was someone you could count on.
      steady: games.filter((points) => points >= 10).length
    }
  })
}

/** Each team's record from the results, for where you stand in the standings. */
function records(scores) {
  return [...scores.entries()].map(([team, byWeek]) => {
    const games = [...byWeek.values()]
    return {
      team,
      wins: games.filter((game) => game.points > game.against).length,
      points: sum(games.map((game) => game.points))
    }
  })
}

const MOVIES = {
  blockbuster: { title: 'The Blockbuster', tagline: 'Big budget. Bigger Sundays.' },
  comeback: { title: 'The Comeback', tagline: 'Counted out in September. Not anymore.' },
  heartbreaker: { title: 'The Heartbreaker', tagline: 'Scored like a contender. The schedule had other plans.' },
  heist: { title: 'The Heist', tagline: 'Won more than the points say. Nobody saw it coming.' },
  thriller: { title: 'The Thriller', tagline: 'Every week came down to the final drive.' },
  rollercoaster: { title: 'The Rollercoaster', tagline: 'Boom. Bust. Repeat.' },
  slowburn: { title: 'The Slow Burn', tagline: 'No drama. Just points, every single week.' }
}

/**
 * Your season as a kind of movie. Each kind has a test and a strength, and the
 * strongest one that applies wins. Luck in the standings outranks close games,
 * so a season of narrow wins on few points is a heist before it is a thriller. A season that fits none of the stronger kinds
 * is a rollercoaster or a slow burn, whichever side of the league's typical week
 * to week swing it sits on.
 */
function movie(story, scores, myId, league) {
  const games = story.weekly.filter((week) => week.against != null)
  const wins = games.filter((week) => week.points > week.against).length
  const losses = games.length - wins
  const winRate = games.length ? wins / games.length : 0
  const close = games.filter((week) => Math.abs(week.points - week.against) < 10).length
  const values = story.weekly.map((week) => week.points)
  const swing = spread(values) / (mean(values) || 1)
  const swings = [...scores.values()].map((byWeek) => {
    const list = [...byWeek.values()].map((week) => week.points)
    return spread(list) / (mean(list) || 1)
  })
  const typicalSwing = swings.length ? [...swings].sort((a, b) => a - b)[Math.floor(swings.length / 2)] : swing

  const table = records(scores).sort((a, b) => b.wins - a.wins || b.points - a.points)
  const recordRank = myId ? table.findIndex((entry) => entry.team === myId) + 1 : 0
  const pointsRank = story.points.rank || 0
  const early = games.slice(0, 4)
  const later = games.slice(4)
  const earlyWins = early.filter((week) => week.points > week.against).length
  const laterWins = later.filter((week) => week.points > week.against).length

  const options = []
  if (pointsRank === 1 && winRate >= 0.6) {
    options.push({ key: 'blockbuster', strength: 3, reason: `The most points in the league and a ${wins}-${losses} record.` })
  }
  if (early.length === 4 && earlyWins <= 1 && later.length >= 3 && laterWins / later.length >= 0.6) {
    options.push({
      key: 'comeback',
      strength: 2.8,
      reason: `${earlyWins}-${4 - earlyWins} after four weeks, ${laterWins}-${later.length - laterWins} since.`
    })
  }
  if (recordRank && pointsRank && recordRank - pointsRank >= 3) {
    options.push({
      key: 'heartbreaker',
      strength: 2 + (recordRank - pointsRank) * 0.2,
      reason: `${ordinal(pointsRank)} in points, ${ordinal(recordRank)} in the standings.`
    })
  }
  if (recordRank && pointsRank && pointsRank - recordRank >= 3) {
    options.push({
      key: 'heist',
      strength: 2 + (pointsRank - recordRank) * 0.2,
      reason: `${ordinal(recordRank)} in the standings with the ${ordinal(pointsRank)} most points.`
    })
  }
  if (games.length && close >= 3 && close / games.length >= 0.35) {
    options.push({
      key: 'thriller',
      strength: 1.5 + close / games.length,
      reason: `${close} of your ${games.length} games were decided by less than 10 points.`
    })
  }
  const low = Math.min(...values)
  const high = Math.max(...values)
  options.push(
    swing >= typicalSwing
      ? { key: 'rollercoaster', strength: 1, reason: `Your weeks swung from ${low.toFixed(1)} to ${high.toFixed(1)}.` }
      : { key: 'slowburn', strength: 1, reason: `Every week landed between ${low.toFixed(1)} and ${high.toFixed(1)}.` }
  )

  const pick = options.sort((a, b) => b.strength - a.strength)[0]
  const [star, ...costars] = story.topPlayers
  return {
    key: pick.key,
    ...MOVIES[pick.key],
    reason: pick.reason,
    starring: star?.name || league.teamName,
    with: costars.slice(0, 2).map((player) => player.name),
    record: `${wins}-${losses}`
  }
}

/** The lines on the summary card, in the order they read. */
export function summaryLines(story) {
  const lines = []
  if (story.topPlayers[0]) lines.push(['Top player', story.topPlayers[0].name])
  if (story.topGames[0]) lines.push(['Top game', `${story.topGames[0].name}, ${story.topGames[0].points.toFixed(1)}`])
  lines.push(['Points', story.points.total.toFixed(1)])
  lines.push(['Your movie', story.movie.title])
  if (story.twin) lines.push(['Fantasy twin', story.twin.name])
  if (story.homeField) lines.push(['Home field', story.homeField.city || story.homeField.stadium])
  return lines
}
