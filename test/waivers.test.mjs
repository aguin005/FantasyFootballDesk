import test from 'node:test'
import assert from 'node:assert/strict'
import { rankCandidates } from '../scripts/lib/waivers.mjs'

test('the reasons count one as one, and say nothing about no change', () => {
  const free = (playerId, trendAdds, ownershipChange) => ({ playerId, position: 'RB', projected: 5, trendAdds, ownershipChange })
  const board = rankCandidates([free('a', 1, 1), free('b', 1200, -2.5), free('c', 0, 0)], [], {}, 10)
  const reasons = Object.fromEntries(board.map((player) => [player.playerId, player.reasons.slice(1)]))
  assert.deepEqual(reasons, {
    a: ['Added by 1 Sleeper manager in the last 24 hours', 'Rostered percentage up 1 point today'],
    b: ['Added by 1,200 Sleeper managers in the last 24 hours', 'Rostered percentage down 2.5 points today'],
    c: []
  })
})
