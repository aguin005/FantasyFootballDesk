import fs from 'node:fs/promises'
import path from 'node:path'
import { getJSON } from '../lib/http.mjs'
import { sleeperInjury } from '../lib/injury.mjs'

const BASE = 'https://api.sleeper.app/v1'
// Sleeper's documented API has no projections, but the host their own app talks to
// does, and it is publicly readable with no auth. Undocumented means it can change
// without notice, so every call here degrades to null rather than failing the run.
const INTERNAL = 'https://api.sleeper.com'
const PROJECTION_POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']
const CACHE_DIR = path.resolve('.cache')
const PLAYERS_CACHE = path.join(CACHE_DIR, 'sleeper-players.json')
const ONE_DAY_MS = 24 * 60 * 60 * 1000

/** Current NFL season and week, straight from Sleeper. This is our clock for everything. */
export function getState() {
  return getJSON(`${BASE}/state/nfl`, { label: 'Sleeper state' })
}

export function getUser(username) {
  return getJSON(`${BASE}/user/${encodeURIComponent(username)}`, { label: 'Sleeper user' })
}

export function getLeagues(userId, season) {
  return getJSON(`${BASE}/user/${userId}/leagues/nfl/${season}`, { label: 'Sleeper leagues' })
}

export function getLeague(leagueId) {
  return getJSON(`${BASE}/league/${leagueId}`, { label: `Sleeper league ${leagueId}` })
}

export function getRosters(leagueId) {
  return getJSON(`${BASE}/league/${leagueId}/rosters`, { label: `Sleeper rosters ${leagueId}` })
}

export function getLeagueUsers(leagueId) {
  return getJSON(`${BASE}/league/${leagueId}/users`, { label: `Sleeper users ${leagueId}` })
}

/**
 * This week's head to head pairings. Rosters sharing a matchup_id play each other,
 * and points update live on game day. A failure only costs the matchup card, so it
 * resolves to an empty list rather than taking the league down with it.
 */
export async function getMatchups(leagueId, week) {
  try {
    const matchups = await getJSON(`${BASE}/league/${leagueId}/matchups/${week}`, {
      label: `Sleeper matchups ${leagueId}`
    })
    // A week outside the league's schedule answers null rather than a list.
    return Array.isArray(matchups) ? matchups : []
  } catch (error) {
    console.warn(`Sleeper matchups unavailable for ${leagueId}: ${error.message}`)
    return []
  }
}

/**
 * A week other than the current one, kept on disk for a day. Finished weeks only
 * change with a stat correction and future weeks only hold the pairings, and one
 * refresh reads every week of the season, so asking again on each run would be a
 * dozen requests for answers that have not moved. Only the fields used are kept.
 */
async function getSettledMatchups(leagueId, week) {
  // v2 keeps each roster's starters and every player's points, for the season
  // story. A copy from before that holds neither and is read again.
  const file = path.join(CACHE_DIR, `sleeper-matchups-v2-${leagueId}-${week}.json`)
  try {
    const stat = await fs.stat(file)
    if (Date.now() - stat.mtimeMs < ONE_DAY_MS) return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    // Not cached yet.
  }
  const matchups = (await getMatchups(leagueId, week)).map(
    ({ roster_id, matchup_id, points, custom_points, starters, players_points }) => ({
      roster_id,
      matchup_id,
      points,
      custom_points,
      starters,
      players_points
    })
  )
  if (matchups.length > 0) {
    await fs.mkdir(CACHE_DIR, { recursive: true })
    await fs.writeFile(file, JSON.stringify(matchups))
  }
  return matchups
}

/**
 * Your starters in a past week, the lineup Sleeper kept for that week's matchup.
 * Null when the matchup could not be read, so the caller can try again later
 * rather than recording an empty lineup.
 */
export async function getStarters(leagueId, rosterId, week, players) {
  const matchups = await getMatchups(leagueId, week)
  const mine = matchups.find((entry) => entry.roster_id === rosterId)
  if (!mine?.starters) return null
  return mine.starters
    .filter((playerId) => playerId && playerId !== '0')
    .map((playerId) => {
      const player = players[playerId] || {}
      return { playerId, name: playerName(player, playerId), position: player.position || '', team: player.team || 'FA' }
    })
}

/**
 * Most added players, used as a "news just broke" signal across every league.
 * It is one waiver signal among four, so a failure here degrades to no trend data
 * rather than taking the whole refresh down with it.
 */
export async function getTrendingAdds(lookbackHours = 24, limit = 200) {
  const counts = new Map()
  try {
    const rows = await getJSON(
      `${BASE}/players/nfl/trending/add?lookback_hours=${lookbackHours}&limit=${limit}`,
      { label: 'Sleeper trending' }
    )
    for (const row of rows) counts.set(row.player_id, row.count)
  } catch (error) {
    console.warn(`Sleeper trending adds unavailable: ${error.message}`)
  }
  return counts
}

/**
 * The full player map is close to 5MB and Sleeper asks that it be pulled at most
 * once a day, so it is cached on disk and reused until it goes stale.
 */
export async function getAllPlayers() {
  try {
    const stat = await fs.stat(PLAYERS_CACHE)
    if (Date.now() - stat.mtimeMs < ONE_DAY_MS) {
      return JSON.parse(await fs.readFile(PLAYERS_CACHE, 'utf8'))
    }
  } catch {
    // No cache yet, fall through and download.
  }

  const players = await getJSON(`${BASE}/players/nfl`, { label: 'Sleeper players' })
  await fs.mkdir(CACHE_DIR, { recursive: true })
  await fs.writeFile(PLAYERS_CACHE, JSON.stringify(players))
  return players
}

/**
 * Weekly projections for every fantasy position, keyed by player id.
 *
 * Leave week undefined for season totals, which is what trade evaluation needs.
 * The response carries pts_std, pts_half_ppr, and pts_ppr, so the caller picks the
 * one that matches the league's own scoring rather than assuming.
 */
export async function getProjections(season, week) {
  const positions = PROJECTION_POSITIONS.map((position) => `position[]=${position}`).join('&')
  const path = week ? `${season}/${week}` : `${season}`
  const url = `${INTERNAL}/projections/nfl/${path}?season_type=regular&${positions}`

  try {
    const rows = await getJSON(url, { label: `Sleeper projections ${path}` })
    const byPlayer = new Map()
    for (const row of rows) {
      if (row?.player_id && row.stats) byPlayer.set(String(row.player_id), row.stats)
    }
    console.log(`Sleeper projections for ${path}: ${byPlayer.size} players`)
    return byPlayer
  } catch (error) {
    console.warn(`Sleeper projections unavailable for ${path}: ${error.message}`)
    return new Map()
  }
}

/**
 * Points actually scored in a finished week, for every player at every fantasy
 * position, kickers and team defenses included, from the same host as the
 * projections. A row without points is a player who played and scored nothing.
 */
export async function getStats(season, week) {
  const positions = PROJECTION_POSITIONS.map((position) => `position[]=${position}`).join('&')
  const url = `${INTERNAL}/stats/nfl/${season}/${week}?season_type=regular&${positions}`
  try {
    const rows = await getJSON(url, { label: `Sleeper stats ${season}/${week}` })
    const byPlayer = new Map()
    for (const row of rows) {
      if (row?.player_id && row.stats) byPlayer.set(String(row.player_id), row.stats)
    }
    console.log(`Sleeper stats for ${season}/${week}: ${byPlayer.size} players`)
    return byPlayer
  } catch (error) {
    console.warn(`Sleeper stats unavailable for ${season}/${week}: ${error.message}`)
    return new Map()
  }
}

/** Which of Sleeper's point totals matches a league's points per catch. */
export function pointsKey(receptionPoints) {
  const reception = receptionPoints ?? 1
  if (reception >= 1) return 'pts_ppr'
  if (reception > 0) return 'pts_half_ppr'
  return 'pts_std'
}

/** Full PPR, half PPR, or standard, read off the league's own scoring settings. */
function scoringKey(league) {
  return pointsKey(league.scoring_settings?.rec ?? 0)
}

function pointsFor(stats, key) {
  const value = stats?.[key]
  return typeof value === 'number' ? Number(value.toFixed(1)) : null
}

/**
 * Everything the dashboard needs for one Sleeper league, in our normalized shape.
 * options.include holds Sleeper ids to keep as free agents however obscure they
 * are, which is how a backup with a fresh opening makes the board.
 */
export async function loadLeague(
  leagueId,
  userId,
  players,
  trending,
  projections,
  seasonProjections,
  week,
  options = {}
) {
  const include = options.include || new Set()
  const lastWeek = options.lastWeek >= 1 ? options.lastWeek : null
  // Every week played so far, for each team's recent scores and the season series
  // in matchup prep. Last week's is the one the result on Today reads.
  const pastWeeks = lastWeek ? Array.from({ length: lastWeek }, (_, index) => index + 1) : []
  const [league, rosters, users, matchups, ...pastMatchups] = await Promise.all([
    getLeague(leagueId),
    getRosters(leagueId),
    getLeagueUsers(leagueId),
    getMatchups(leagueId, week),
    ...pastWeeks.map((past) => getSettledMatchups(leagueId, past))
  ])
  const lastMatchups = lastWeek ? pastMatchups[lastWeek - 1] : []
  // The rest of the regular season's pairings, for the playoff picture.
  const finalWeek = regularSeasonEnd(league)
  const futureWeeks = []
  for (let next = week + 1; finalWeek && next <= finalWeek; next++) futureWeeks.push(next)
  const futureMatchups = await Promise.all(futureWeeks.map((next) => getSettledMatchups(leagueId, next)))

  const myRoster = rosters.find((roster) => roster.owner_id === userId)
  if (!myRoster) return null

  const key = scoringKey(league)
  const weekly = projections || new Map()
  const season = seasonProjections || new Map()

  const owner = users.find((user) => user.user_id === userId)
  const rostered = new Set(rosters.flatMap((roster) => roster.players || []))
  const byRoster = new Map((matchups || []).map((entry) => [entry.roster_id, entry]))

  /** Lineup slot and this week's points for each player on one roster. */
  const lineupFor = (entry) => {
    const slots = starterSlots(league.roster_positions, entry.starters)
    const reserve = new Set(entry.reserve || [])
    const taxi = new Set(entry.taxi || [])
    const scored = byRoster.get(entry.roster_id)?.players_points || {}
    return (playerId) => ({
      slot: slots.get(playerId) || (reserve.has(playerId) ? 'IR' : taxi.has(playerId) ? 'TAXI' : 'BE'),
      starter: slots.has(playerId),
      points: typeof scored[playerId] === 'number' ? Number(scored[playerId].toFixed(2)) : null
    })
  }

  const myLineup = lineupFor(myRoster)
  const roster = (myRoster.players || []).map((playerId) => {
    const player = players[playerId] || {}
    return {
      playerId,
      espnId: player.espn_id ? String(player.espn_id) : null,
      name: playerName(player, playerId),
      position: player.position || '',
      team: player.team || 'FA',
      ...myLineup(playerId),
      injuryStatus: sleeperInjury(player),
      injuryNote: player.injury_body_part || null,
      projected: pointsFor(weekly.get(playerId), key),
      seasonProjected: pointsFor(season.get(playerId), key)
    }
  })

  const candidates = []
  for (const [playerId, player] of Object.entries(players)) {
    if (rostered.has(playerId)) continue
    if (!player.active) continue
    if (!FANTASY_POSITIONS.has(player.position)) continue
    const trendAdds = trending.get(playerId) || 0
    // Deep free agents are skipped to keep the pool small, except defenses, which
    // Sleeper ranks low but streaming needs every one of, and anyone with an opening.
    const keep = player.position === 'DEF' || include.has(playerId)
    if (!keep && trendAdds === 0 && (player.search_rank ?? 9999) > 300) continue
    candidates.push({
      playerId,
      espnId: player.espn_id ? String(player.espn_id) : null,
      name: playerName(player, playerId),
      position: player.position,
      team: player.team || 'FA',
      injuryStatus: sleeperInjury(player),
      trendAdds,
      searchRank: player.search_rank ?? null,
      projected: pointsFor(weekly.get(playerId), key),
      seasonProjected: pointsFor(season.get(playerId), key),
      percentOwned: null,
      ownershipChange: null
    })
  }

  // Every roster in the league, which the trade tab and the matchup both need.
  // Sleeper returns them all in the same call that returns yours.
  const teams = rosters.map((entry) => {
    const owner = users.find((user) => user.user_id === entry.owner_id)
    const lineup = lineupFor(entry)
    return {
      teamId: entry.roster_id,
      name: owner?.metadata?.team_name || owner?.display_name || `Roster ${entry.roster_id}`,
      isMine: entry.owner_id === userId,
      roster: (entry.players || []).map((playerId) => {
        const player = players[playerId] || {}
        return {
          playerId,
          espnId: player.espn_id ? String(player.espn_id) : null,
          name: playerName(player, playerId),
          position: player.position || '',
          team: player.team || 'FA',
          ...lineup(playerId),
          injuryStatus: sleeperInjury(player),
          projected: pointsFor(weekly.get(playerId), key),
          seasonProjected: pointsFor(season.get(playerId), key)
        }
      })
    }
  })

  return {
    id: `sleeper:${leagueId}`,
    teams,
    platform: 'sleeper',
    name: league.name,
    teamName: owner?.metadata?.team_name || owner?.display_name || 'My team',
    record: formatRecord(myRoster.settings?.wins, myRoster.settings?.losses, myRoster.settings?.ties),
    scoring: key === 'pts_ppr' ? 'Full PPR' : key === 'pts_half_ppr' ? 'Half PPR' : 'Standard',
    receptionPoints: league.scoring_settings?.rec ?? 0,
    // Every starting and bench spot. Injured reserve and taxi spots are settings
    // of their own and not in this list.
    rosterSpots: league.roster_positions?.length || null,
    // The lineup in order, which is how the open app reads Sleeper's starters when
    // it syncs live scores and lineup changes between refreshes.
    lineupSlots: lineupSlots(league.roster_positions),
    matchup: findMatchup(matchups, myRoster.roster_id, week),
    lastMatchup: lastWeek ? findMatchup(lastMatchups, myRoster.roster_id, lastWeek) : null,
    results: pastResults(pastWeeks, pastMatchups),
    lineups: pastLineups(pastWeeks, pastMatchups, myRoster.roster_id, players),
    season: seasonOutline(league, rosters, [[week, matchups], ...futureWeeks.map((next, index) => [next, futureMatchups[index]])]),
    roster,
    candidates
  }
}

/** The last week of the regular season, or null when the league has no playoffs set. */
function regularSeasonEnd(league) {
  const start = Number(league.settings?.playoff_week_start)
  return start > 1 ? start - 1 : null
}

/**
 * What the playoff picture needs from the league: how many teams qualify, when
 * the regular season ends, each team's record as Sleeper has it, and every
 * regular season game from this week on. weeks is [week, matchups] pairs. Null
 * for a league without playoffs.
 */
export function seasonOutline(league, rosters, weeks) {
  const settings = league.settings || {}
  const playoffTeams = Number(settings.playoff_teams) || null
  const lastWeek = regularSeasonEnd(league)
  if (!playoffTeams || !lastWeek) return null
  const divisions = Number(settings.divisions) > 1

  const pairings = []
  for (const [week, matchups] of weeks) {
    if (week > lastWeek) continue
    const games = new Map()
    for (const entry of matchups || []) {
      if (entry.matchup_id == null) continue
      if (!games.has(entry.matchup_id)) games.set(entry.matchup_id, [])
      games.get(entry.matchup_id).push(entry.roster_id)
    }
    for (const sides of games.values()) {
      if (sides.length === 2) pairings.push({ week, a: sides[0], b: sides[1] })
    }
  }

  return {
    playoffTeams,
    lastWeek,
    // An extra game each week against the league's median score.
    median: Boolean(settings.league_average_match),
    tiebreak: 'points',
    records: rosters.map((roster) => ({
      teamId: roster.roster_id,
      wins: roster.settings?.wins ?? 0,
      losses: roster.settings?.losses ?? 0,
      ties: roster.settings?.ties ?? 0,
      pointsFor: (roster.settings?.fpts ?? 0) + (roster.settings?.fpts_decimal ?? 0) / 100,
      division: divisions ? roster.settings?.division ?? null : null
    })),
    pairings
  }
}

/**
 * Your roster in every finished week, starters and bench, each with the points
 * Sleeper scored for them in your league. Starters come in lineup order and an
 * empty starting spot is skipped. A week whose call failed is left out.
 */
export function pastLineups(weeks, perWeek, rosterId, players) {
  const lineups = []
  weeks.forEach((week, index) => {
    const mine = (perWeek[index] || []).find((entry) => entry.roster_id === rosterId)
    if (!mine?.players_points) return
    const starting = new Set((mine.starters || []).filter((id) => id && id !== '0'))
    const ids = [...starting, ...Object.keys(mine.players_points).filter((id) => !starting.has(id))]
    lineups.push({
      week,
      players: ids.map((playerId) => {
        const player = players[playerId] || {}
        const points = mine.players_points[playerId]
        return {
          playerId,
          espnId: player.espn_id ? String(player.espn_id) : null,
          name: playerName(player, playerId),
          position: player.position || '',
          team: player.team || 'FA',
          starter: starting.has(playerId),
          points: typeof points === 'number' ? Number(points.toFixed(2)) : null
        }
      })
    })
  })
  return lineups
}

/**
 * Every finished game this season, one entry per game: the week, both rosters and
 * their totals. A week whose call failed is simply missing, and a pairing where
 * neither side scored was never played.
 */
export function pastResults(weeks, perWeek) {
  const results = []
  weeks.forEach((week, index) => {
    const games = new Map()
    for (const entry of perWeek[index] || []) {
      if (entry.matchup_id == null) continue
      if (!games.has(entry.matchup_id)) games.set(entry.matchup_id, [])
      games.get(entry.matchup_id).push(entry)
    }
    for (const sides of games.values()) {
      if (sides.length !== 2) continue
      const [a, b] = sides
      const aPoints = totalPoints(a)
      const bPoints = totalPoints(b)
      if (aPoints == null || bPoints == null || (aPoints === 0 && bPoints === 0)) continue
      results.push({ week, a: a.roster_id, aPoints, b: b.roster_id, bPoints })
    }
  })
  return results
}

/**
 * The roster you face this week and both live totals, or null on a bye week, in
 * the playoffs once you are out, or when the matchups call failed.
 */
function findMatchup(matchups, rosterId, week) {
  const mine = (matchups || []).find((entry) => entry.roster_id === rosterId)
  if (mine?.matchup_id == null) return null
  const theirs = matchups.find(
    (entry) => entry.matchup_id === mine.matchup_id && entry.roster_id !== rosterId
  )
  if (!theirs) return null
  return {
    week,
    opponentTeamId: theirs.roster_id,
    score: totalPoints(mine),
    opponentScore: totalPoints(theirs)
  }
}

/** A commissioner's manual adjustment, when there is one, replaces the computed total. */
function totalPoints(entry) {
  const value = entry.custom_points ?? entry.points
  return typeof value === 'number' ? Number(value.toFixed(2)) : null
}

const FANTASY_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF'])

const BENCH_SLOTS = new Set(['BN', 'IR', 'TAXI'])
const SLOT_NAMES = { SUPER_FLEX: 'SFLEX', WRRB_FLEX: 'W/R', REC_FLEX: 'W/T', IDP_FLEX: 'IDP' }

/**
 * Sleeper lists the league's lineup in roster_positions, and every roster's starters
 * array follows that order slot for slot with the bench left out. Zipping the two is
 * the only way to know which starter is sitting in a flex spot, which start and sit
 * needs, since a flex starter can be replaced by any RB, WR, or TE.
 */
function starterSlots(rosterPositions = [], starters = []) {
  const lineup = lineupSlots(rosterPositions)
  const slots = new Map()
  starters.forEach((playerId, index) => {
    // An empty lineup spot comes back as "0" rather than being left out.
    if (!playerId || playerId === '0') return
    slots.set(playerId, lineup[index] || 'FLEX')
  })
  return slots
}

/** The league's starting slots in order, under the names the dashboard uses. */
export function lineupSlots(rosterPositions = []) {
  return rosterPositions.filter((position) => !BENCH_SLOTS.has(position)).map((position) => SLOT_NAMES[position] || position)
}

function formatRecord(wins, losses, ties) {
  const base = `${wins ?? 0}-${losses ?? 0}`
  return ties ? `${base}-${ties}` : base
}

function playerName(player, fallbackId) {
  if (player.full_name) return player.full_name
  if (player.first_name) return `${player.first_name} ${player.last_name}`.trim()
  return fallbackId
}
