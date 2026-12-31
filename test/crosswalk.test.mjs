import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCrosswalk, fillEspnIds } from '../scripts/lib/crosswalk.mjs'

const row = (display_name, espn_id, gsis_id = '', position = 'WR') => ({ display_name, espn_id, gsis_id, position })
const player = (full_name, rest = {}) => ({ full_name, position: 'WR', active: true, ...rest })
/** The ESPN id each Sleeper player ends up with. */
const fill = (players, rows) => {
  fillEspnIds(players, rows)
  return Object.fromEntries(Object.entries(players).map(([id, entry]) => [id, entry.espn_id ? String(entry.espn_id) : null]))
}

test('a missing ESPN id is filled by the league id first, then by name', () => {
  const rows = [row('Sam Smith Jr.', '77.0', '00-1'), row('Alex Jones', '88')]
  assert.deepEqual(fill({ 1: player('S. Smith', { gsis_id: ' 00-1' }), 2: player('Alex Jones'), 3: player('Alex Jones', { position: 'TE' }) }, rows), { 1: '77', 2: '88', 3: null })
  assert.deepEqual(fill({ 1: player('Alex Jones', { active: false }) }, rows), { 1: null }, 'retired')
})

test('two players with one name never share an ESPN id', () => {
  const rows = [row('Sam Smith', '77', '00-1')]
  const known = { 10: player('Sam Smith', { espn_id: 77 }), 20: player('Sam Smith') }
  assert.deepEqual(fill(known, rows), { 10: '77', 20: null }, 'Sleeper has it on one of them')
  assert.equal(buildCrosswalk(known).byEspnId.get('77').sleeperId, '10')
  assert.deepEqual(fill({ 10: player('Sam Smith'), 20: player('Sam Smith', { gsis_id: '00-1' }) }, rows), { 10: null, 20: '77' }, 'the league id says which')
  assert.deepEqual(fill({ 10: player('Sam Smith'), 20: player('Sam Smith') }, rows), { 10: null, 20: null }, 'nothing says which')
  assert.deepEqual(fill({ 10: player('Sam Smith', { espn_id: 77, active: false }), 20: player('Sam Smith') }, rows), { 10: '77', 20: '77' }, 'an old record of the same man')
})
