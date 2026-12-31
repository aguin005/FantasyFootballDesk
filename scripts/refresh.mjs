import fs from 'node:fs/promises'
import path from 'node:path'
import * as sleeper from './adapters/sleeper.mjs'
import * as espn from './adapters/espn.mjs'
import { buildCrosswalk, fillEspnIds, linkIds } from './lib/crosswalk.mjs'
import { fetchNews, fetchInjuries, applyGameDayInjuries, attachNews, holdFeedInjuries } from './lib/news.mjs'
import { rankCandidates } from './lib/waivers.mjs'
import { loadCSV, loadUsage, usageNotes } from './lib/usage.mjs'
import { loadPrevious, diffRuns } from './lib/history.mjs'
import { headshot } from './lib/images.mjs'
import {
  LAST_WEEK,
  loadSchedule,
  loadByeWeeks,
  attachGame,
  attachNextGame,
  gameSoon,
  inGameWindow,
  seasonWeek,
  weekFinished,
  weekSchedule
} from './lib/schedule.mjs'
import { addByeOptions, laterWeeks } from './lib/byes.mjs'
import { addWeather, loadForecasts } from './lib/weather.mjs'
import { playoffPicture } from './lib/playoffs.mjs'
import { DATA_FILE } from '../web/src/lib/dataFile.js'
import { isPin, isSealed, openWithPin, seal, siteSalt } from '../web/src/lib/lock.js'
import { lockPicks, pickReport, readHistory, recordWeek, statsId, weeksToRecord, writeHistory } from './lib/picks.mjs'
import { buildDepth, findOpportunities, openingCandidates } from './lib/opportunity.mjs'
import { loadGameLogs, gameLogFor, opponentHistoryFor, swingFor } from './lib/gamelog.mjs'
import { loadPointsAllowed, rankDefenses, opponentDefenseFor } from './lib/defense.mjs'
import { fetchFeeds, buildRosterIndex, matchToRoster, foldEspnNews, mergeNews } from './lib/feeds.mjs'
import { fetchSocial } from './lib/social.mjs'
import { buildFreeAgentPool, collectMentions, consensusForLeague } from './lib/consensus.mjs'

const OUTPUT = path.resolve('web/public/data', DATA_FILE)
// A few bytes saying when the data was generated. The open app checks it every
// minute and only downloads the full file when this has changed.
const STAMP = path.resolve('web/public/data/stamp.json')

async function main() {
  const config = JSON.parse(await fs.readFile(path.resolve('leagues.config.json'), 'utf8'))

  // The PIN that locks the published data, from the SITE_PIN secret. Without one
  // the dashboard is published readable, the way it always was.
  const pin = (process.env.SITE_PIN || '').trim()
  if (pin && !isPin(pin)) throw new Error('SITE_PIN must be exactly 6 digits, with nothing else in it.')
  const salt = pin ? await siteSalt(process.env.GITHUB_REPOSITORY || 'local') : null
  const weights = config.waiverWeights
  const waiverLimit = config.waiverLimit ?? 25

  const state = await sleeper.getState()
  const season = state.season
  // Sleeper counts from the start again after the season, so once the last week's
  // games are over nothing it says can move this season's dashboard off that week.
  const over = weekFinished(await loadSchedule(season, LAST_WEEK))
  const scoringWeek = over ? LAST_WEEK : seasonWeek(state)
  const scoringSchedule = await loadSchedule(season, scoringWeek)
  // Once Monday night is over the dashboard plans for the next week: its waivers,
  // its matchups and its lineup. The regular season ends at week 18.
  const rolled = scoringWeek < LAST_WEEK && weekFinished(scoringSchedule)
  const week = rolled ? scoringWeek + 1 : scoringWeek
  console.log(
    rolled
      ? `Week ${scoringWeek} is over, refreshing ${season} week ${week}`
      : `Refreshing ${season} week ${week}`
  )

  // Read the last run before anything overwrites it.
  const previous = await unlockPrevious(await loadPrevious(config.siteUrl), pin)

  const [players, trending, newsByPlayer, injuriesByPlayer, usage, logs, allowed, schedule, nextSchedule, weekly, seasonal, byeWeeks] =
    await Promise.all([
      sleeper.getAllPlayers(),
      sleeper.getTrendingAdds(),
      fetchNews(),
      fetchInjuries(),
      loadUsage(season),
      loadGameLogs(season),
      loadPointsAllowed(season),
      rolled ? loadSchedule(season, week) : scoringSchedule,
      loadSchedule(season, week + 1),
      sleeper.getProjections(season, week),
      sleeper.getProjections(season),
      loadByeWeeks(season)
    ])

  // The bye planner looks two weeks past this one, at their games and projections.
  const later = await Promise.all(
    laterWeeks(week, LAST_WEEK).map(async (next) => ({
      week: next,
      schedule: next === week + 1 ? nextSchedule : await loadSchedule(season, next),
      projections: await sleeper.getProjections(season, next)
    }))
  )

  // Game day weather, before any player is given a game, so each player's game
  // carries its forecast. Two weeks out is as far as a forecast goes.
  const nearSchedules = [schedule, nextSchedule, ...later.map((entry) => entry.schedule)]
  const forecasts = await loadForecasts(nearSchedules)
  for (const near of nearSchedules) addWeather(near, forecasts)

  // The players file is already downloaded for usage, so this costs no request.
  const nflversePlayers = await loadCSV('players/players.csv', 'nflverse players').catch(() => [])
  const filled = fillEspnIds(players, nflversePlayers)
  if (filled) console.log(`Filled ESPN ids for ${filled} Sleeper players from nflverse`)
  const late = applyGameDayInjuries(players, injuriesByPlayer, schedule)
  if (late) console.log(`Near kickoff, ESPN's injury feed is worse than Sleeper's daily file for ${late} players`)

  // Checked across the whole NFL once, then matched against each league's free agents.
  const opportunities = findOpportunities(buildDepth(players, weekly, seasonal, injuriesByPlayer))
  console.log(`${opportunities.size} players have an opening from a teammate's injury`)

  // Feeds are fetched alongside everything else but matched later, once the
  // rosters exist to match against.
  const [feedItems, socialItems] = await Promise.all([
    fetchFeeds(config.newsFeeds),
    fetchSocial(config.social)
  ])
  const crosswalk = buildCrosswalk(players)

  const leagues = []
  const problems = []

  if (config.sleeper?.username && !config.sleeper.username.startsWith('YOUR_')) {
    try {
      const user = await sleeper.getUser(config.sleeper.username)
      const sleeperLeagues = await sleeper.getLeagues(user.user_id, season)
      for (const league of sleeperLeagues) {
        // Each league on its own, so one that fails leaves the others standing.
        try {
          const loaded = await sleeper.loadLeague(
            league.league_id,
            user.user_id,
            players,
            trending,
            weekly,
            seasonal,
            week,
            { include: new Set(opportunities.keys()), lastWeek: week - 1 }
          )
          if (loaded) leagues.push(loaded)
        } catch (error) {
          problems.push(`Sleeper ${league.name || league.league_id}: ${error.message}`)
        }
      }
    } catch (error) {
      problems.push(`Sleeper: ${error.message}`)
    }
  }

  for (const league of config.espn || []) {
    if (String(league.leagueId).startsWith('0000')) continue
    try {
      leagues.push(await espn.loadLeague(league, season, week, { lastWeek: week - 1 }))
    } catch (error) {
      problems.push(`ESPN ${league.leagueId}: ${error.message}`)
    }
  }

  // Stops before anything is written, so the last good copy stays.
  if (leagues.length === 0) {
    for (const problem of problems) console.warn(`Problem: ${problem}`)
    console.error('No leagues loaded. Check leagues.config.json and your ESPN secrets.')
    process.exit(1)
  }

  for (const league of leagues) {
    for (const player of league.roster) {
      enrich(player, crosswalk, newsByPlayer, injuriesByPlayer, usage)
      attachGame(player, schedule)
    }
    // The injury feed answers with hundreds of designations, so none at all means
    // it failed, not that the league got healthy.
    if (injuriesByPlayer.size === 0) {
      const held = holdFeedInjuries([league], previous)
      if (held) console.log(`Injury feed down, kept last run's designation for ${held} players in ${league.name}`)
    }

    // Other teams only need enough to price a trade and follow the matchup, so they
    // skip news. The game is what tells the matchup which starters have played.
    for (const team of league.teams || []) {
      for (const player of team.roster) {
        player.usage = usage.get(player.espnId) || null
        player.image = headshot(player)
        attachGame(player, schedule)
      }
    }

    league.candidates.push(...openingCandidates(league, opportunities, players, weekly, seasonal))

    for (const player of league.roster) {
      if (player.position === 'DEF') attachNextGame(player, nextSchedule)
    }

    for (const candidate of league.candidates) {
      enrich(candidate, crosswalk, newsByPlayer, injuriesByPlayer, usage)
      attachGame(candidate, schedule)
      if (candidate.position === 'DEF') attachNextGame(candidate, nextSchedule)
      // Sleeper ids are the player ids in a Sleeper league, and the crosswalk
      // supplies them for ESPN players.
      const sleeperId = league.platform === 'sleeper' ? candidate.playerId : candidate.sleeperId
      candidate.opportunity = (sleeperId && opportunities.get(sleeperId)) || null
      // By the stats id, since Sleeper counts a defense's adds under its team.
      if (!candidate.trendAdds) candidate.trendAdds = trending.get(statsId(candidate, league.platform)) || 0
      candidate.usageSignal = usageSignal(candidate.usage)
    }

    // Your players and free agents are the ones the player sheet opens for, so
    // they carry this season's log, last season against this week's opponent, and
    // how that opponent's defense has held up against their position.
    const defenses = rankDefenses(allowed, league.receptionPoints)
    for (const player of [...league.roster, ...league.candidates]) {
      player.gameLog = gameLogFor(player, logs, league.receptionPoints)
      player.vsOpponent = opponentHistoryFor(player, logs, league.receptionPoints)
      player.opponentDefense = opponentDefenseFor(player, defenses)
    }

    // Matchup prep judges both lineups by how much each starter's score swings, so
    // your players and the team you face carry it. Other teams skip it to keep the
    // file small. The opponent's players get ESPN ids first, since the logs use them.
    const opponent = (league.teams || []).find(
      (team) => league.matchup && String(team.teamId) === String(league.matchup.opponentTeamId)
    )
    for (const player of opponent?.roster || []) linkIds(player, crosswalk)
    for (const player of [...league.roster, ...(opponent?.roster || [])]) {
      player.swing = swingFor(player, logs, league.receptionPoints)
    }
    addByeOptions(league, { week, later, defenses, byeWeeks })

    // Each team's chance of making the playoffs. The adapter's outline of the
    // season is only an input, so it is not shipped.
    league.playoffs = playoffPicture(league, { week })
    delete league.season

    league.waivers = rankCandidates(league.candidates, league.roster, weights, waiverLimit)
  }

  // Waiver columns are read once, against the free agents across every league, then
  // each league keeps only the names it can actually claim.
  const mentions = await collectMentions(feedItems, buildFreeAgentPool(leagues), week)
  for (const league of leagues) {
    league.consensus = consensusForLeague(league, mentions)
    delete league.candidates
  }

  // The app's own track record: this week's top picks lock at its first kickoff,
  // every finished week since is recorded, and each pick is graded against your
  // starters. The workflow keeps the file on its own branch.
  const history = await readHistory(season)
  const historyBefore = JSON.stringify(history)
  if (history) {
    const kickoffs = [...schedule.values()].map((game) => Date.parse(game.kickoffISO)).filter(Number.isFinite)
    const firstKickoff = kickoffs.length ? Math.min(...kickoffs) : NaN
    const locked = lockPicks(history, leagues, previous, week, firstKickoff)
    if (locked.length) console.log(`Locked the week ${week} waiver picks for ${locked.join(', ')}`)
    await recordFinishedWeeks(history, leagues, {
      season,
      // Not the same as rolled: the last week ends without a next one to move on to.
      lastFinished: weekFinished(scoringSchedule) ? scoringWeek : scoringWeek - 1,
      players,
      crosswalk
    })
    for (const league of leagues) {
      // A week skipped for a late start has no lock still to come.
      const pending = !history.leagues[league.id]?.picks[week] && Date.now() < firstKickoff
      league.pickReport = pickReport(history, league, pending ? new Date(firstKickoff).toISOString() : null)
    }
    await writeHistory(history)
  }
  const historyChanged = Boolean(history) && JSON.stringify(history) !== historyBefore

  const rosterIndex = buildRosterIndex(leagues)
  const news = mergeNews([
    matchToRoster(socialItems, rosterIndex),
    foldEspnNews(leagues),
    matchToRoster(feedItems, rosterIndex)
  ])
  console.log(`${news.length} stories mention someone you roster`)

  // The rest of the regular season, a week at a time, for the schedule panel. The
  // weeks the bye planner already loaded are not read twice, and a week with no
  // games on file is left out instead of showing as a week of byes.
  const laterSchedules = []
  for (let next = week + 1; next <= LAST_WEEK; next++) {
    const games = later.find((entry) => entry.week === next)?.schedule ?? (await loadSchedule(season, next))
    // Too far out for a forecast, but the roof is known.
    const entry = weekSchedule(addWeather(games, forecasts), next)
    if (entry.games.length > 0) laterSchedules.push(entry)
  }

  const current = {
    generatedAt: new Date().toISOString(),
    timezone: config.timezone || 'America/Los_Angeles',
    news,
    season,
    week,
    schedule: weekSchedule(schedule, week),
    laterSchedules,
    byeWeeks,
    leagues,
    problems
  }

  current.changes = diffRuns(previous, current)

  await fs.mkdir(path.dirname(OUTPUT), { recursive: true })
  await fs.writeFile(OUTPUT, pin ? `${JSON.stringify(await seal(current, pin, { salt }))}\n` : JSON.stringify(current, null, 2))
  console.log(pin ? 'Locked the published dashboard with your PIN' : 'SITE_PIN is not set, so the published dashboard is readable by anyone')
  await fs.writeFile(STAMP, `${JSON.stringify({ generatedAt: current.generatedAt })}\n`)

  // The workflow reads these to decide whether to queue the next run itself, and when.
  const gameWindow = inGameWindow(schedule)
  const soon = gameSoon(schedule) || gameSoon(nextSchedule)
  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(process.env.GITHUB_OUTPUT, `game_window=${gameWindow}\ngame_soon=${soon}\nhistory_changed=${historyChanged}\n`)
  }
  if (gameWindow) console.log('Games are on or about to start, so the workflow will run again in about 10 minutes')

  const fresh = current.changes.filter((entry) => entry.isNew).length
  console.log(
    `Wrote ${leagues.length} leagues, ${fresh} new changes, ${current.changes.length} on the board`
  )
  for (const problem of problems) console.warn(`Problem: ${problem}`)
}

/**
 * The previous run, opened with the PIN when it was published locked. A run
 * locked with another PIN, after the PIN changed, cannot be read, and What
 * changed starts over from this run.
 */
async function unlockPrevious(previous, pin) {
  if (!isSealed(previous)) return previous
  if (!pin) {
    console.warn('The last published run is locked and SITE_PIN is not set, so What changed starts over')
    return null
  }
  try {
    return (await openWithPin(previous, pin)).value
  } catch {
    console.warn('The last published run was locked with a different PIN, so What changed starts over')
    return null
  }
}

/**
 * Records every finished week the pick history is missing. Stats and byes are
 * fetched once per week and shared, lineups once per league per week, and only
 * for weeks not yet on file, so a normal run makes no extra requests.
 */
async function recordFinishedWeeks(history, leagues, { season, lastFinished, players, crosswalk }) {
  const needed = new Map(leagues.map((league) => [league, weeksToRecord(history, league, lastFinished)]))
  const weeks = [...new Set([...needed.values()].flat())]
  if (weeks.length === 0) return

  const stats = new Map()
  const byes = new Map()
  for (const week of weeks) {
    stats.set(week, await sleeper.getStats(season, week))
    byes.set(week, weekSchedule(await loadSchedule(season, week), week).byes)
  }

  for (const [league, list] of needed) {
    const mine = (league.teams || []).find((team) => team.isMine)
    const [platform, leagueId] = league.id.split(':')
    for (const week of list) {
      const starters = !mine
        ? null
        : platform === 'sleeper'
          ? await sleeper.getStarters(leagueId, mine.teamId, week, players)
          : await espn.getStarters(season, leagueId, mine.teamId, week)
      const withIds = starters?.map((player) => {
        const sleeperId = platform === 'espn' ? crosswalk.byEspnId.get(player.espnId)?.sleeperId : player.sleeperId
        return { ...player, statsId: statsId({ ...player, sleeperId }, platform) }
      })
      const saved = recordWeek(history, league, week, {
        starters: withIds,
        stats: stats.get(week),
        key: sleeper.pointsKey(league.receptionPoints),
        byes: byes.get(week)
      })
      console.log(saved ? `Graded the waiver picks against week ${week} for ${league.name}` : `Week ${week} could not be graded yet for ${league.name}`)
    }
  }
}

function enrich(player, crosswalk, newsByPlayer, injuriesByPlayer, usage) {
  linkIds(player, crosswalk)
  attachNews(player, newsByPlayer, injuriesByPlayer)
  player.image = headshot(player)
  player.usage = player.espnId ? usage.get(player.espnId) || null : null
  player.usageNotes = usageNotes(player.usage)
  return player
}

/**
 * One number from the role signals, for the waiver ranker to normalize alongside
 * projections and add velocity. Depth chart position is weighted heavily in
 * September, when it is the only role data that exists.
 */
function usageSignal(entry) {
  if (!entry) return null
  let signal = 0
  if (entry.depthRank === 1) signal += 50
  else if (entry.depthRank === 2) signal += 20
  if (entry.snapPct != null) signal += entry.snapPct * 0.5
  if (entry.targetShare != null) signal += entry.targetShare * 1.5
  if (entry.snapTrend != null) signal += entry.snapTrend * 2
  if (entry.targetTrend != null) signal += entry.targetTrend * 2
  return signal
}

// Exit as soon as the file is written. Idle keep-alive sockets otherwise hold the
// process open for another ten seconds or so on every run.
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
