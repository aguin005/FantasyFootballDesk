import test from 'node:test'
import assert from 'node:assert/strict'
import { headshot } from '../scripts/lib/images.mjs'
import { pictureSources } from '../web/src/lib/pictures.js'
import { teamLogos } from '../web/src/lib/teams.js'

test('photos and logos are asked for at the size shown, with the full file to fall back on', () => {
  const photo = headshot({ espnId: '1', position: 'QB' })
  assert.deepEqual(pictureSources(photo), ['https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/1.png&w=212&h=154', photo])
  assert.match(pictureSources(photo, { large: true })[0], /&w=384&h=279$/)
  for (const logo of [headshot({ position: 'DEF', team: 'KC' }), teamLogos('KC').dark]) {
    assert.match(pictureSources(logo)[0], /^https:\/\/a\.espncdn\.com\/combiner\/i\?img=\/i\/teamlogos\/nfl\/500(-dark)?\/kc\.png&w=96&h=96$/)
    assert.equal(pictureSources(logo)[1], logo)
  }
})

test('pictures from elsewhere are left as they are', () => {
  const thumb = headshot({ sleeperId: '7', position: 'WR' })
  assert.deepEqual(pictureSources(thumb), [thumb])
  assert.deepEqual(pictureSources(null), [])
})
