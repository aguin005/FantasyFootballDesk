import { getJSON } from './http.mjs'
import { injuryLevel, normalizeInjury, sleeperInjury } from './injury.mjs'
import { gameFor } from './schedule.mjs'

const NEWS_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=50'
const FANTASY_NEWS_URL =
  'https://site.api.espn.com/apis/fantasy/v2/games/ffl/news/players?limit=50'
const INJURY_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries'

/**
 * ESPN tags each article with the athletes it mentions, and those athlete ids are
 * the same ids the fantasy API uses. That tagging is what lets us attach a story
 * to a specific player instead of fuzzy matching on headlines.
 *
 * Two sources are tried, because the general news feed is the one ESPN blocks most
 * often. Neither is essential, so a total failure returns an empty map and the rest
 * of the refresh carries on with rosters and waivers intact.
 */
export async function fetchNews() {
  for (const [label, url] of [['ESPN news', NEWS_URL], ['ESPN fantasy news', FANTASY_NEWS_URL]]) {
    try {
      const data = await getJSON(url, { label })
      const articles = data.articles || data.feed || []
      if (articles.length > 0) return indexByAthlete(articles)
    } catch (error) {
      console.warn(`${label} unavailable: ${error.message}`)
    }
  }
  console.warn('No news feed responded. Injuries and waivers still work.')
  return new Map()
}

function indexByAthlete(articles) {
  const byPlayer = new Map()

  for (const article of articles) {
    const item = {
      headline: article.headline,
      summary: article.description || article.story || '',
      published: article.published,
      url: article.links?.web?.href || null
    }

    const athleteIds = new Set()
    for (const category of article.categories || []) {
      const id = category.athleteId ?? category.athlete?.id
      if (id) athleteIds.add(String(id))
    }
    // The fantasy feed nests its player ids differently from the general feed.
    for (const athlete of article.athletes || []) {
      if (athlete.id) athleteIds.add(String(athlete.id))
    }

    for (const id of athleteIds) {
      if (!byPlayer.has(id)) byPlayer.set(id, [])
      byPlayer.get(id).push(item)
    }
  }

  return byPlayer
}

/** An athlete's ESPN id, from the links to their page or headshot when the record does not carry it. */
function athleteId(athlete) {
  if (athlete?.id) return String(athlete.id)
  const urls = [...(athlete?.links || []).map((link) => link.href), athlete?.headshot?.href]
  return urls.map((url) => /\/(?:id|full)\/(\d+)/.exec(url || '')?.[1]).find(Boolean) || null
}

/** Current injury designations keyed by ESPN athlete id. */
export async function fetchInjuries() {
  const byPlayer = new Map()
  let records = 0
  try {
    const data = await getJSON(INJURY_URL, { label: 'ESPN injuries' })
    for (const team of data.injuries || []) {
      for (const record of team.injuries || []) {
        records++
        const id = athleteId(record.athlete)
        if (!id) continue
        byPlayer.set(id, {
          status: normalizeInjury(record.status),
          detail: record.shortComment || record.longComment || record.details?.type || null,
          date: record.date || null
        })
      }
    }
    console.log(`ESPN injury feed: ${byPlayer.size} of ${records} records tied to a player`)
  } catch (error) {
    console.warn(`Injury feed unavailable: ${error.message}`)
  }
  return byPlayer
}

const RECENT_WINDOW_MS = 72 * 60 * 60 * 1000

export function attachNews(player, newsByPlayer, injuriesByPlayer) {
  const stories = player.espnId ? newsByPlayer.get(player.espnId) || [] : []
  player.news = stories
    .filter((item) => !item.published || Date.now() - Date.parse(item.published) < RECENT_WINDOW_MS)
    .slice(0, 3)

  const injury = player.espnId ? injuriesByPlayer.get(player.espnId) : null
  if (injury?.status) {
    // The platform's own designation wins. One that only this feed knows is
    // marked, so it can be held through a run where the feed is down.
    if (!player.injuryStatus && injury.status) player.injurySource = 'feed'
    player.injuryStatus = player.injuryStatus || injury.status
    player.injuryNote = player.injuryNote || injury.detail
  }
  return player
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000

/**
 * Sleeper's designations come from a file downloaded once a day, so on a Sunday
 * they predate the inactives. Within a day of a player's kickoff, a worse one in
 * ESPN's feed, which is read on every run, replaces it. The rest of the week
 * Sleeper's own wins, since ESPN can still carry last week's Out. Returns how
 * many changed.
 */
export function applyGameDayInjuries(players, injuriesByPlayer, schedule, now = Date.now()) {
  let changed = 0
  for (const player of Object.values(players || {})) {
    const own = sleeperInjury(player)
    const feed = player.espn_id ? injuriesByPlayer.get(String(player.espn_id))?.status : null
    if (!own || injuryLevel(feed) <= injuryLevel(own)) continue
    const kickoff = Date.parse(gameFor(player, schedule)?.kickoffISO)
    if (!(Math.abs(kickoff - now) < ONE_DAY_MS)) continue
    player.injury_status = feed
    changed++
  }
  return changed
}

/**
 * Keeps last run's designation for roster players whose only source was ESPN's
 * injury feed, for a run where that feed is down. Without it they read healthy
 * for one run and newly injured on the next, which shows a false Healthier change
 * and then flags the same injury as new again. A designation from Sleeper or
 * ESPN's league data is never held, so a player they clear is cleared. Returns how
 * many were held.
 */
export function holdFeedInjuries(leagues, previous) {
  const before = new Map()
  for (const league of previous?.leagues || []) {
    for (const player of league.roster || []) before.set(`${league.id}:${player.playerId}`, player)
  }
  let held = 0
  for (const league of leagues) {
    for (const player of league.roster) {
      const past = before.get(`${league.id}:${player.playerId}`)
      if (player.injuryStatus || past?.injurySource !== 'feed' || !past.injuryStatus) continue
      player.injuryStatus = past.injuryStatus
      player.injuryNote = player.injuryNote || past.injuryNote || null
      player.injurySource = 'feed'
      held++
    }
  }
  return held
}
