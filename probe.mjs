// Temporary: checks the season history against the real leagues. Prints numbers
// and ids only, since workflow logs are public.
import fs from 'node:fs'

const data = JSON.parse(fs.readFileSync('web/public/data/dashboard.json', 'utf8'))
console.log('week', data.week, 'leagues', data.leagues.length, 'problems', data.problems.length)
for (const league of data.leagues) {
  const history = league.history
  const mine = league.teams.find((team) => team.isMine)
  const results = new Map()
  for (const game of league.results || []) {
    if (String(game.a) === String(mine.teamId)) results.set(game.week, game.aPoints)
    if (String(game.b) === String(mine.teamId)) results.set(game.week, game.bPoints)
  }
  console.log(`\n${league.platform}: ${history.weeks.length} weeks, ${Object.keys(history.players).length} players, ${Object.keys(history.venues).length} stadiums`)
  for (const week of history.weeks) {
    const starters = week.players.filter((player) => player.starter)
    const sum = starters.reduce((total, player) => total + (player.points || 0), 0)
    const result = results.get(week.week)
    const missing = week.players.filter((player) => !player.kickoffISO).length
    const nulls = starters.filter((player) => player.points == null).length
    console.log(`week ${week.week}: ${week.players.length} players, ${starters.length} starters, starter sum ${sum.toFixed(2)}, result ${result ?? '-'}, match ${result != null && Math.abs(sum - result) < 0.05}, no game ${missing}, null points ${nulls}`)
  }
  const slots = {}
  for (const week of history.weeks) for (const player of week.players) {
    if (!player.starter || !player.kickoffISO) continue
    const at = new Date(player.kickoffISO)
    const day = at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' })
    const hour = Number(at.toLocaleTimeString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/New_York' }))
    slots[`${day} ${hour}`] = (slots[`${day} ${hour}`] || 0) + 1
  }
  console.log('kickoffs', JSON.stringify(slots))
  console.log('roofs', JSON.stringify(Object.values(history.venues).map((venue) => venue.roof).reduce((count, roof) => ({ ...count, [roof]: (count[roof] || 0) + 1 }), {})))
  console.log('images', Object.values(history.players).filter((player) => player.image).length, 'of', Object.keys(history.players).length)
}
console.log('\nbytes', JSON.stringify(data).length)
