import fs from 'node:fs/promises'
import path from 'node:path'
import { COMMA, NEWLINE, QUOTE, RETURN, parseCSV, toNumber } from './csv.mjs'
import { timedFetch } from './http.mjs'

const RELEASES = 'https://github.com/nflverse/nflverse-data/releases/download'
const CACHE_DIR = path.resolve('.cache')
const ONE_DAY_MS = 24 * 60 * 60 * 1000

/**
 * Projections are backward looking. A running back who took over a starting job on
 * Sunday still carries a backup's projection on Wednesday, which is exactly the
 * window where a waiver claim is cheap. Snap share, target share, and depth chart
 * rank move first, so they are what this module adds.
 *
 * Everything keys to ESPN player ids, since that is what the rest of the project
 * already uses. nflverse ships a players file with espn_id, pfr_id, and gsis_id on
 * every row, which is the join.
 */
export async function loadUsage(season) {
  try {
    const players = await loadCSV('players/players.csv', 'nflverse players')
    const idMap = buildIdMap(players)

    const [weekly, snaps, depth] = await Promise.all([
      loadSeasonCSV('stats_player', `stats_player_week_${season}.csv`, season),
      loadSeasonCSV('snap_counts', `snap_counts_${season}.csv`, season),
      loadSeasonCSV('depth_charts', `depth_charts_${season}.csv`, season, loadDepthCharts)
    ])

    // Each file on its own, since one can be missing while the other is up to date.
    const oldTargets = weekly.usedSeason !== season
    const oldSnaps = snaps.usedSeason !== season

    const usage = new Map()
    applyTargets(usage, weekly.rows, idMap.byGsis, oldTargets)
    applySnaps(usage, snaps.rows, idMap.byPfr, oldSnaps)
    applyDepth(usage, depth.rows)
    if (oldTargets) console.log(`No ${season} player stats, so target share comes from ${weekly.usedSeason}`)
    if (oldSnaps) console.log(`No ${season} snap counts, so snap share comes from ${snaps.usedSeason}`)
    for (const entry of usage.values()) {
      entry.staleTargets = oldTargets && entry.targetShare != null
      entry.staleSnaps = oldSnaps && entry.snapPct != null
    }

    console.log(`Usage data covers ${usage.size} players`)
    return usage
  } catch (error) {
    console.warn(`nflverse usage data unavailable: ${error.message}`)
    return new Map()
  }
}

export function buildIdMap(players) {
  const byGsis = new Map()
  const byPfr = new Map()
  for (const player of players) {
    if (!player.espn_id) continue
    const espnId = String(player.espn_id).replace(/\.0$/, '')
    if (player.gsis_id) byGsis.set(player.gsis_id, espnId)
    if (player.pfr_id) byPfr.set(player.pfr_id, espnId)
  }
  return { byGsis, byPfr }
}

function entryFor(usage, espnId) {
  if (!usage.has(espnId)) {
    usage.set(espnId, {
      snapPct: null,
      snapTrend: null,
      targetShare: null,
      targetTrend: null,
      passRole: null,
      touchesPerGame: null,
      depthRank: null,
      depthPosition: null,
      staleTargets: false,
      staleSnaps: false
    })
  }
  return usage.get(espnId)
}

/** Latest week against the average of the three before it, which is where role changes show. */
function applyTargets(usage, rows, byGsis, stale) {
  const byPlayer = groupByPlayer(rows, (row) => byGsis.get(row.player_id))
  for (const [espnId, weeks] of byPlayer) {
    const shares = weeks.map((row) => toNumber(row.target_share)).filter((value) => value != null)
    if (shares.length === 0) continue
    const entry = entryFor(usage, espnId)
    entry.targetShare = round(headline(shares, stale) * 100)
    entry.targetTrend = stale ? null : trend(shares)
    applyRole(entry, weeks)
  }
}

/**
 * Routes run is the number that separates a passing down back from a two down
 * back, and it is not in any free dataset. nflverse carries no routes column, and
 * PFF and Fantasy Points Data both sell it.
 *
 * The share of a player's touches that arrive through the air is the closest free
 * substitute. A back at 40% is catching passes; a back at 5% is taking handoffs and
 * leaving on third down, which is the distinction that matters for PPR.
 */
function applyRole(entry, weeks) {
  const recent = weeks.slice(-4)
  let targets = 0
  let carries = 0
  for (const row of recent) {
    targets += toNumber(row.targets) ?? 0
    carries += toNumber(row.carries) ?? 0
  }
  const touches = targets + carries
  if (touches < 8) return
  entry.passRole = round((targets / touches) * 100)
  entry.touchesPerGame = round(touches / recent.length)
}

function applySnaps(usage, rows, byPfr, stale) {
  const byPlayer = groupByPlayer(rows, (row) => byPfr.get(row.pfr_player_id))
  for (const [espnId, weeks] of byPlayer) {
    const pcts = weeks.map((row) => toNumber(row.offense_pct)).filter((value) => value != null)
    if (pcts.length === 0) continue
    const entry = entryFor(usage, espnId)
    entry.snapPct = round(headline(pcts, stale) * 100)
    entry.snapTrend = stale ? null : trend(pcts)
  }
}

/**
 * In season the latest week is the story. Out of season a single final week is
 * noise, since rested starters and eliminated teams distort it, so the closing
 * four week average is the more honest number.
 */
function headline(values, stale) {
  if (!stale) return values[values.length - 1]
  const window = values.slice(-4)
  return window.reduce((sum, value) => sum + value, 0) / window.length
}

/**
 * Depth charts are published before week one, which makes them the only role signal
 * that exists in September. pos_rank 1 is the starter at that spot.
 */
export function applyDepth(usage, rows) {
  const latest = new Map()
  for (const row of rows) {
    if (!row.espn_id) continue
    // Depth charts cover the whole roster. Only fantasy positions matter here.
    if (!FANTASY_DEPTH_POSITIONS.has(row.pos_abb)) continue
    const espnId = String(row.espn_id).replace(/\.0$/, '')
    const rank = toNumber(row.pos_rank)
    if (rank == null) continue
    const stamp = row.dt || ''
    const existing = latest.get(espnId)
    if (!existing || stamp >= existing.stamp) {
      // Depth charts call kickers PK, and everywhere else in the app they are K.
      const position = row.pos_abb === 'PK' ? 'K' : row.pos_abb || row.pos_name
      latest.set(espnId, { stamp, rank, position })
    }
  }
  for (const [espnId, record] of latest) {
    const entry = entryFor(usage, espnId)
    entry.depthRank = record.rank
    entry.depthPosition = record.position
  }
}

const FANTASY_DEPTH_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'PK'])

/**
 * The depth chart rows applyDepth can use, in file order. The file holds every
 * chart published this season, close to a million rows by December, and building
 * them all held the refresh up for seconds. This walks the raw bytes instead,
 * looks at the position first, and builds a row only for a fantasy player with no
 * newer row already read. A file with quotes, carriage returns or a missing
 * column goes through the full reader.
 */
export function depthRows(bytes) {
  const headerEnd = bytes.indexOf(NEWLINE)
  const header = bytes.toString('utf8', 0, Math.max(headerEnd, 0)).split(',')
  // The last of a repeated column wins, as it does in parseCSV.
  const [dt, espnId, pos, rank] = ['dt', 'espn_id', 'pos_abb', 'pos_rank'].map((name) => header.lastIndexOf(name))
  if (Math.min(dt, espnId, pos, rank) < 0 || bytes.includes(QUOTE) || bytes.includes(RETURN)) {
    return parseCSV(bytes.toString())
  }

  const rows = []
  const newest = new Map()
  // Where each field of the current line starts.
  const starts = new Int32Array(header.length + 1)
  const field = (index) => bytes.toString('utf8', starts[index], starts[index + 1] - 1)

  let end
  for (let start = headerEnd + 1; start < bytes.length; start = end + 1) {
    end = bytes.indexOf(NEWLINE, start)
    if (end < 0) end = bytes.length

    // The position sits near the end of the line, so count back to it. On a line
    // with the wrong number of fields this can land elsewhere, and the count below
    // drops that line anyway.
    let to = end
    for (let left = header.length - 1 - pos; left > 0 && to > start; ) if (bytes[--to] === COMMA) left--
    let from = to
    while (from > start && bytes[from - 1] !== COMMA) from--
    if (!FANTASY_DEPTH_POSITIONS.has(bytes.toString('utf8', from, to))) continue

    let count = 1
    starts[0] = start
    for (let i = start; i < end; i++) if (bytes[i] === COMMA) starts[count++] = i + 1
    if (count !== header.length) continue
    starts[count] = end + 1

    const row = { dt: field(dt), espn_id: field(espnId), pos_abb: field(pos), pos_rank: field(rank) }
    if (toNumber(row.pos_rank) == null || row.dt < newest.get(row.espn_id)) continue
    newest.set(row.espn_id, row.dt)
    rows.push(row)
  }
  return rows
}

function groupByPlayer(rows, resolveId) {
  const byPlayer = new Map()
  for (const row of rows) {
    const espnId = resolveId(row)
    if (!espnId) continue
    if (!byPlayer.has(espnId)) byPlayer.set(espnId, [])
    byPlayer.get(espnId).push(row)
  }
  for (const weeks of byPlayer.values()) {
    weeks.sort((a, b) => toNumber(a.week) - toNumber(b.week))
  }
  return byPlayer
}

function trend(values) {
  if (values.length < 2) return null
  const latest = values[values.length - 1]
  const priorWindow = values.slice(Math.max(0, values.length - 4), values.length - 1)
  const priorAverage = priorWindow.reduce((sum, value) => sum + value, 0) / priorWindow.length
  return round((latest - priorAverage) * 100)
}

function round(value) {
  return value == null ? null : Number(value.toFixed(1))
}

/** Falls back to last season when this season's file does not exist yet. */
async function loadSeasonCSV(tag, filename, season, load = loadCSV) {
  try {
    return { rows: await load(`${tag}/${filename}`, filename), usedSeason: season }
  } catch (error) {
    const previous = Number(season) - 1
    const fallback = filename.replace(String(season), String(previous))
    const rows = await load(`${tag}/${fallback}`, fallback)
    return { rows, usedSeason: previous }
  }
}

// Several modules read the same nflverse files in the same run. Sharing the
// pending read means each file is downloaded and parsed once.
const pending = new Map()

export function loadCSV(assetPath, label) {
  if (!pending.has(assetPath)) {
    pending.set(
      assetPath,
      readCSV(assetPath, label).catch((error) => {
        pending.delete(assetPath)
        throw error
      })
    )
  }
  return pending.get(assetPath)
}

async function readCSV(assetPath, label) {
  return parseCSV((await readAsset(assetPath, label)).toString())
}

// Kept out of the shared reads above, since these are not all of the file's rows.
async function loadDepthCharts(assetPath, label) {
  return depthRows(await readAsset(assetPath, label))
}

/** The file's bytes, from the day old cache when there is one. */
async function readAsset(assetPath, label) {
  const cacheKey = path.join(CACHE_DIR, `nflverse-${assetPath.replace(/\//g, '-')}`)

  try {
    const stat = await fs.stat(cacheKey)
    if (Date.now() - stat.mtimeMs < ONE_DAY_MS) {
      return await fs.readFile(cacheKey)
    }
  } catch {
    // No cache yet.
  }

  // These files run to tens of megabytes, so they get a longer deadline.
  const response = await timedFetch(
    `${RELEASES}/${assetPath}`,
    { headers: { 'user-agent': 'fantasy-dashboard/1.0 (personal use)' } },
    90 * 1000
  )
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status}`)

  const bytes = Buffer.from(await response.text())
  await fs.mkdir(CACHE_DIR, { recursive: true })
  await fs.writeFile(cacheKey, bytes)
  return bytes
}

/** Human readable notes for the dashboard, only when the numbers say something. */
export function usageNotes(entry) {
  if (!entry) return []
  const notes = []
  const snapSuffix = entry.staleSnaps ? ' last season' : ''
  const suffix = entry.staleTargets ? ' last season' : ''

  // A zero here means the player did not take a snap, which is not worth a line.
  if (entry.snapPct > 0) {
    const direction =
      entry.snapTrend > 4 ? ', trending up' : entry.snapTrend < -4 ? ', trending down' : ''
    notes.push(`Played ${entry.snapPct}% of snaps${snapSuffix}${direction}`)
  }
  if (entry.targetShare > 0) {
    notes.push(`Saw ${entry.targetShare}% of targets${suffix}`)
  }
  if (entry.passRole != null && entry.touchesPerGame >= 4) {
    const shape =
      entry.passRole >= 40
        ? 'mostly through the air'
        : entry.passRole <= 12
          ? 'almost entirely on handoffs'
          : 'split between carries and targets'
    notes.push(`${entry.touchesPerGame} touches a game${suffix}, ${shape}`)
  }
  if (entry.depthRank === 1) {
    notes.push(`Listed first on the depth chart at ${entry.depthPosition}`)
  } else if (entry.depthRank === 2) {
    notes.push(`Listed second at ${entry.depthPosition}`)
  }
  return notes
}
