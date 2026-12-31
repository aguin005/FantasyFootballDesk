import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { normalizeName } from './feeds.mjs'
import { timedFetch } from './http.mjs'
import { injuryLevel } from './injury.mjs'

/**
 * What the fantasy press is telling everyone to add this week.
 *
 * RSS gives a headline and two sentences, and the actual recommendations live in
 * the article body, so waiver columns get fetched and read. Bodies are cached by
 * URL forever, since a published article does not change, which turns this into a
 * handful of fetches on Tuesday and Wednesday rather than a cost on every run.
 */

const CACHE_DIR = path.resolve('.cache/articles')
const MAX_ARTICLES = 12
// Some feeds keep a column up for weeks. One from last week names players who have
// been claimed since, so only the past seven days count, as in the news feeds.
const COLUMN_AGE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_BODY_CHARS = 40000
const MIN_BODY_CHARS = 500
const EXTRACTION_VERSION = 'v2'
// Narrow on purpose. A wide window lets "drop Cade Otton for streaming options"
// swallow the next player named after it, which is a false negative rather than a
// false positive, and those are harder to notice.
const NEGATIVE_WINDOW = 25

export const WAIVER_HEADLINE =
  /(waiver|pickup|pick-up|add\/drop|must-add|streamer|sleeper pick|start 'em|adds? for week)/i

// Names appearing just after these are being recommended away from, not toward.
// Word boundaries are load bearing here: without them "waiver wire" matches
// "waive" and the filter silently excludes every name in a waiver column.
const NEGATIVE = /\b(drops?|dropping|cut|bench|sell|avoid|fade|release)\b/i

const SUFFIXES = /\s+(jr|sr|ii|iii|iv|v)$/

export async function collectMentions(items, pool, week) {
  const articles = items
    .filter((item) => item.url && WAIVER_HEADLINE.test(item.headline))
    .filter((item) => !item.published || Date.now() - Date.parse(item.published) < COLUMN_AGE_MS)
    .sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0))
    .slice(0, MAX_ARTICLES)

  if (articles.length === 0) {
    console.log('No waiver columns in the feeds yet this week')
    return new Map()
  }

  const mentions = new Map()
  let read = 0

  // Side by side, since a site that hangs takes thirty seconds to give up on, and
  // a dozen of those in a row would use up most of the workflow's time limit.
  const bodies = await Promise.all(articles.map((article) => readArticle(article.url)))
  for (const [index, article] of articles.entries()) {
    const body = bodies[index]
    if (!body) continue
    read++

    const text = ` ${normalizeName(`${article.headline} ${body}`)} `
    for (const [variant, player] of pool) {
      const position = findMention(text, variant)
      if (position === -1) continue

      const key = player.key
      if (!mentions.has(key)) {
        mentions.set(key, { player, sources: new Set(), firstPosition: 1 })
      }
      const entry = mentions.get(key)
      entry.sources.add(article.source)
      // Writers lead with their top recommendation, so how early a name appears is
      // a weak but real signal of how strongly it is being pushed.
      entry.firstPosition = Math.min(entry.firstPosition, position / text.length)
    }
  }

  console.log(`Read ${read} of ${articles.length} waiver columns, ${mentions.size} players named`)
  return mentions
}

/** Position of the first mention that is not preceded by drop, cut, bench, or sell. */
function findMention(text, variant) {
  const needle = ` ${variant}`
  let index = text.indexOf(needle)

  while (index !== -1) {
    const before = text.slice(Math.max(0, index - NEGATIVE_WINDOW), index)
    if (!NEGATIVE.test(before)) return index
    index = text.indexOf(needle, index + needle.length)
  }
  return -1
}

/**
 * Every free agent across your leagues, indexed by the spellings an article might
 * use. Restricting the search to players you could actually claim is what keeps the
 * hundred rostered names an article mentions in passing out of the results.
 */
export function buildFreeAgentPool(leagues) {
  const pool = new Map()

  for (const league of leagues) {
    for (const candidate of league.candidates || []) {
      if (!candidate.name || candidate.position === 'DEF') continue
      const base = normalizeName(candidate.name)
      if (base.split(' ').length < 2) continue

      const player = {
        key: base.replace(SUFFIXES, ''),
        name: candidate.name,
        position: candidate.position,
        team: candidate.team,
        image: candidate.image
      }

      for (const variant of new Set([base, base.replace(SUFFIXES, '')])) {
        if (!pool.has(variant)) pool.set(variant, player)
      }
    }
  }

  return pool
}

/**
 * The consensus board for one league: named players who are free agents here,
 * carrying your own model's score for the same player so the disagreements show.
 */
export function consensusForLeague(league, mentions) {
  const available = new Map()
  for (const candidate of league.candidates || []) {
    // A column names an injured starter to explain why that player's backup is the
    // add, so someone who is out this week is almost never the recommendation.
    if (!candidate.name || injuryLevel(candidate.injuryStatus) >= 3) continue
    available.set(normalizeName(candidate.name).replace(SUFFIXES, ''), candidate)
  }

  const rows = []
  for (const [key, entry] of mentions) {
    const candidate = available.get(key)
    if (!candidate) continue

    const ranked = (league.waivers || []).findIndex(
      (player) => player.playerId === candidate.playerId
    )

    rows.push({
      playerId: candidate.playerId,
      name: candidate.name,
      position: candidate.position,
      team: candidate.team,
      image: candidate.image,
      sources: [...entry.sources].sort(),
      count: entry.sources.size,
      modelScore: ranked === -1 ? null : league.waivers[ranked].score,
      modelRank: ranked === -1 ? null : ranked + 1,
      firstPosition: entry.firstPosition
    })
  }

  return rows
    .sort((a, b) => b.count - a.count || a.firstPosition - b.firstPosition)
    .slice(0, 8)
}

export async function readArticle(url) {
  const key = crypto.createHash('sha1').update(url).digest('hex')
  // The version changes whenever the extraction does, so cached text from the
  // old extraction is never mistaken for the new.
  const file = path.join(CACHE_DIR, `${key}.${EXTRACTION_VERSION}.txt`)

  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    // Not cached yet.
  }

  try {
    const response = await timedFetch(url, {
      headers: {
        accept: 'text/html',
        'user-agent': 'fantasy-dashboard/1.0 (personal use)'
      }
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const text = stripHTML(await response.text())
    // A very short body is a paywall or a consent wall, not an article.
    if (text.length < MIN_BODY_CHARS) throw new Error('body too short, likely a paywall')

    await fs.mkdir(CACHE_DIR, { recursive: true })
    await fs.writeFile(file, text)
    return text
  } catch (error) {
    console.warn(`Could not read ${url}: ${error.message}`)
    return null
  }
}

/**
 * The column's own text. Fantasy sites wrap each article in menus, related links,
 * and "trending players" sidebars, and every one of those names players, which
 * reads as the writer recommending them. The article element holds just the
 * column on the sites that use one, so it is preferred when present.
 */
export function stripHTML(html) {
  const page = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)[\s>][\s\S]*?<\/\1>/gi, ' ')
  return decode(
    articleOf(page)
      .replace(/<(nav|header|footer|aside|form|figure)[\s>][\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BODY_CHARS)
}

/**
 * The longest article element, or main when there is none. A related-story card
 * nested inside the article ends the match early, which costs the tail of the
 * column rather than letting the rest of the page in.
 */
function articleOf(html) {
  const articles = html.match(/<article[\s>][\s\S]*?<\/article>/gi) || []
  const longest = articles.reduce((best, block) => (block.length > best.length ? block : best), '')
  if (longest.length > 2000) return longest
  const main = html.match(/<main[\s>][\s\S]*?<\/main>/i)
  return main ? main[0] : html
}

/**
 * Named and numeric entities. WordPress writes apostrophes as &#8217;, and left
 * encoded they split names like Ja'Marr Chase so that they never match.
 */
function decode(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&ndash;|&mdash;/g, '-')
    .replace(/&amp;/g, '&')
}
