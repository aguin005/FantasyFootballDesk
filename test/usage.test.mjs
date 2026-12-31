import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseCSV } from '../scripts/lib/csv.mjs'

// The usage module reads its cache relative to the working directory, so it is
// loaded from a scratch one.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-test-'))
fs.mkdirSync(path.join(dir, '.cache'))
process.chdir(dir)
const { applyDepth, depthRows, loadCSV, loadUsage, usageNotes } = await import('../scripts/lib/usage.mjs')

const HEADER = 'dt,team,player_name,espn_id,gsis_id,pos_grp_id,pos_grp,pos_id,pos_name,pos_abb,pos_slot,pos_rank'
const line = (dt, id, pos, rank, name = 'Some Player') => `${dt},BUF,${name},${id},00-1,21,3WR 1TE,1,Position,${pos},1,${rank}`
const NEW = '2026-12-24T17:01:17Z'
const MID = '2026-12-23T17:01:17Z'
const OLD = '2026-03-22T06:38:42Z'
const LINES = [
  line(NEW, 1, 'QB', 2),
  line(NEW, 2, 'WR', 3),
  line(NEW, 2, 'WR', 1), // Listed twice in one chart: the later line wins.
  line(NEW, 3, 'LDE', 1), // Not a fantasy position.
  line(NEW, 4, 'PK', 1, 'José Núñez'),
  line(NEW, '', 'RB', 1),
  line(NEW, 5, 'RB', 'NA'), // No rank, so the older chart still counts.
  line(MID, 1, 'QB', 1),
  line(MID, 5, 'RB', 2),
  line(MID, '4.0', 'PK', 2),
  line(OLD, 6, 'TE', 4), // Gone from every newer chart, and keeps this rank.
  line(OLD, 3, 'TE', 5)
]
const file = (lines, header = HEADER) => [header, ...lines].join('\n') + '\n'

const depth = (rows) => {
  const usage = new Map()
  applyDepth(usage, rows)
  return [...usage].map(([id, entry]) => [id, entry.depthRank, entry.depthPosition])
}
/** The ranks, after checking that the full reader gives the same ones in the same order. */
const ranks = (text) => {
  const found = depth(depthRows(Buffer.from(text)))
  assert.deepEqual(found, depth(parseCSV(text)))
  return found
}
const EXPECTED = [['1', 2, 'QB'], ['2', 1, 'WR'], ['4', 1, 'K'], ['5', 2, 'RB'], ['6', 4, 'TE'], ['3', 5, 'TE']]
const sorted = (list) => [...list].sort((a, b) => a[0] - b[0])

test('the newest chart that ranks a player wins, and only useful rows are built', () => {
  assert.deepEqual(ranks(file(LINES)), EXPECTED)
  const rows = depthRows(Buffer.from(file(LINES)))
  assert.ok(rows.every((row) => ['QB', 'RB', 'WR', 'TE', 'PK'].includes(row.pos_abb)))
  assert.ok(!rows.some((row) => row.dt === MID && row.espn_id === '1'), 'an older row for a ranked player is skipped')
})

test('the order of the charts in the file does not matter', () => {
  const byChart = (stamp) => LINES.filter((text) => text.startsWith(stamp))
  for (const order of [[OLD, MID, NEW], [MID, NEW, OLD]]) {
    assert.deepEqual(sorted(ranks(file(order.flatMap(byChart)))), sorted(EXPECTED))
  }
})

test('reordered, added and repeated columns are read by name', () => {
  const order = [11, 9, 0, 1, 2, 4, 5, 6, 7, 8, 10, 3]
  const move = (text) => ['new', ...order.map((index) => text.split(',')[index]), ''].join(',')
  const header = ['added', ...order.map((index) => HEADER.split(',')[index]), 'last'].join(',')
  assert.deepEqual(ranks(file(LINES.map(move), header)), EXPECTED)
  // parseCSV keeps the last of two columns with one name.
  assert.deepEqual(ranks(file(LINES.map((text) => `${text},9`), `${HEADER},pos_rank`))[0], ['1', 9, 'QB'])
})

test('quoted fields and Windows line endings are read as before', () => {
  const quoted = LINES.map((text) => text.replace('Some Player', '"Player, Jr. ""Some"""'))
  assert.deepEqual(ranks(file(quoted)), EXPECTED)
  assert.deepEqual(ranks(file(LINES.map((text) => text.replace('Some Player', '"Two\nlines"')))), EXPECTED)
  assert.deepEqual(ranks(file(LINES).replace(/\n/g, '\r\n')), EXPECTED)
})

test('lines with the wrong number of fields are dropped', () => {
  const bad = [`${line(NEW, 7, 'QB', 1)},extra`, `${NEW},8,QB,1,1`, '', 'QB,1,1', `extra,${line(NEW, 9, 'QB', 1)}`]
  assert.deepEqual(ranks(file([...bad, ...LINES, ...bad])), EXPECTED)
})

test('a truncated, empty or unfamiliar file reads the same as the full reader', () => {
  const text = file(LINES)
  for (let length = 0; length <= text.length; length++) ranks(text.slice(0, length))
  assert.deepEqual(ranks(''), [])
  assert.deepEqual(ranks('\n'), [])
  assert.deepEqual(ranks(`${HEADER}\n`), [])
  // The columns nflverse used up to 2024.
  assert.deepEqual(ranks('season,club_code,week,depth_team,gsis_id,position\n2024,BUF,1,1,00-1,QB\n'), [])
})

test('last season is read when this one is missing, and other readers still get every row', async () => {
  const depthFile = 'depth_charts/depth_charts_2025.csv'
  const served = {
    'players/players.csv': 'gsis_id,espn_id,pfr_id\n00-1,1,A\n',
    'stats_player/stats_player_week_2026.csv': 'player_id,week,target_share\n',
    'snap_counts/snap_counts_2026.csv': 'pfr_player_id,week,offense_pct\n',
    [depthFile]: file(LINES)
  }
  const { fetch } = globalThis
  const { log } = console
  globalThis.fetch = async (url) => {
    const name = Object.keys(served).find((key) => url.endsWith(key))
    return new Response(name ? served[name] : 'Not Found', { status: name ? 200 : 404 })
  }
  console.log = () => {}
  try {
    const [usage, during] = await Promise.all([loadUsage(2026), loadCSV(depthFile, 'depth charts')])
    assert.deepEqual([...usage].map(([id, entry]) => [id, entry.depthRank, entry.depthPosition]), EXPECTED)
    assert.equal(during.length, LINES.length)
    assert.equal(during[0].player_name, 'Some Player')
    assert.equal(await loadCSV(depthFile, 'depth charts'), during)
    assert.equal(fs.readFileSync(path.join('.cache', 'nflverse-depth_charts-depth_charts_2025.csv'), 'utf8'), file(LINES))
    // Again, now from the cached file.
    assert.deepEqual([...(await loadUsage(2026))], [...usage])
  } finally {
    globalThis.fetch = fetch
    console.log = log
  }
})

test("one missing file does not mark this season's other numbers as last season's", async () => {
  const served = {
    'stats_player/stats_player_week_2028.csv': 'player_id,week,target_share\n00-1,1,0.3\n00-1,2,0.1\n',
    'snap_counts/snap_counts_2027.csv': 'pfr_player_id,week,offense_pct\nA,17,0.5\nA,18,0.7\n',
    'depth_charts/depth_charts_2028.csv': file([])
  }
  const { fetch } = globalThis
  const { log } = console
  globalThis.fetch = async (url) => {
    const name = Object.keys(served).find((key) => url.endsWith(key))
    return new Response(name ? served[name] : 'Not Found', { status: name ? 200 : 404 })
  }
  console.log = () => {}
  try {
    // The players file is still cached from the test before.
    assert.deepEqual(usageNotes((await loadUsage(2028)).get('1')), ['Played 60% of snaps last season', 'Saw 10% of targets'])
  } finally {
    globalThis.fetch = fetch
    console.log = log
  }
})
