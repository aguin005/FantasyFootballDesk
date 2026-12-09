import { normalizeTeam } from './schedule.mjs'
import { venueFor } from './weather.mjs'
import { headshot } from './images.mjs'
import { linkIds } from './crosswalk.mjs'

/**
 * Your season so far, week by week, for the story the app tells in Wrapped:
 * every player on your roster in each finished week, what they scored for you
 * in your league's own scoring, whether they started, and when and where their
 * game was played.
 *
 * Players are listed once with their name and picture, and stadiums once with
 * where they stand, so each week only carries ids.
 *
 * A player's game is found through the opponent the weekly box scores name,
 * which keeps a player traded midseason at the stadium he actually played in.
 * Without a box score row, a defense or a player who did not play, his current
 * team stands in.
 */
export async function seasonHistory(lineups, { scheduleFor, logs, crosswalk }) {
  const weeks = []
  const players = {}
  const venues = {}

  for (const { week, players: roster } of lineups || []) {
    const schedule = await scheduleFor(week)
    const entries = []
    for (const source of roster) {
      const player = linkIds({ ...source }, crosswalk)
      const game = gameOf(player, week, schedule, logs)
      const venue = game ? venueFor(game.entry, game.home) : null
      const key = venue ? venue.stadium || `${game.home} home` : null
      if (venue && !venues[key]) {
        venues[key] = { stadium: venue.stadium, city: venue.city || null, lat: venue.lat, lon: venue.lon, roof: venue.roof }
      }
      players[player.playerId] ||= {
        name: player.name,
        position: player.position,
        team: player.team,
        image: headshot(player)
      }
      entries.push({
        playerId: player.playerId,
        starter: Boolean(player.starter),
        points: player.points ?? null,
        kickoffISO: game?.entry.kickoffISO || null,
        opponent: game?.opponent || null,
        venue: key
      })
    }
    weeks.push({ week, players: entries })
  }

  return { weeks, players, venues }
}

/** The schedule entry for a player's game in one week, with the home team. */
function gameOf(player, week, schedule, logs) {
  const opponent = (logs?.current?.get(player.espnId) || []).find((row) => row.week === week)?.opponent
  if (opponent && schedule.has(opponent)) {
    const entry = schedule.get(opponent)
    return { entry, opponent, home: entry.home ? opponent : entry.opponent }
  }
  const team = normalizeTeam(player.team)
  if (schedule.has(team)) {
    const entry = schedule.get(team)
    return { entry, opponent: entry.opponent, home: entry.home ? team : entry.opponent }
  }
  return null
}
