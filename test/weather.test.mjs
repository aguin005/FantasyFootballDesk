import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  condition,
  factorPhrase,
  weatherAdvice,
  weatherAlerts,
  weatherIcon,
  weatherImpact,
  weatherLine,
  weatherSentence
} from '../web/src/lib/weather.js'
import { summarize, venueFor } from '../scripts/lib/weather.mjs'
import { runRefresh } from './helpers/pipeline.mjs'

// A mild afternoon, changed one field at a time.
const mild = { roof: 'open', stadium: 'Lambeau Field', temp: 52, feelsLike: 50, wind: 6, gusts: 11, precipChance: 5, precip: 0, snow: 0, code: 1 }
const day = (changes) => ({ ...mild, ...changes })

test('weather codes are named, with the worst ranked highest', () => {
  assert.deepEqual([0, 1, 2, 3, 45, 53, 63, 65, 66, 73, 75, 81, 86, 95].map((code) => condition(code).label), [
    'Clear', 'Mostly clear', 'Partly cloudy', 'Cloudy', 'Fog', 'Drizzle', 'Rain', 'Heavy rain', 'Freezing rain',
    'Snow', 'Heavy snow', 'Showers', 'Heavy snow showers', 'Thunderstorms'
  ])
  assert.ok(condition(95).rank > condition(73).rank && condition(73).rank > condition(63).rank && condition(63).rank > condition(3).rank)
  assert.equal(condition(null), null)
})

test('one short line per game', () => {
  assert.equal(weatherLine({ roof: 'dome' }), 'Indoors')
  assert.equal(weatherLine({ roof: 'retractable' }), 'Retractable roof')
  assert.equal(weatherLine({ roof: 'open' }), null, 'too far out for a forecast')
  assert.equal(weatherLine(null), null)
  assert.equal(weatherLine(mild), '52° · Mostly clear')
  assert.equal(weatherLine(day({ code: 63, precipChance: 70, wind: 18 })), '52° · Rain 70% · Wind 18 mph')
  assert.equal(weatherLine(day({ code: 73, precipChance: null })), '52° · Snow', 'no chance on file')
  assert.equal(weatherLine(day({ code: 51, precipChance: 1, precip: 0.02 })), '52° · Cloudy', 'drizzle at a 1% chance reads as cloudy')
  assert.equal(weatherLine(day({ code: 61, precipChance: 20 })), '52° · Light rain 20%')
  assert.equal(weatherLine(day({ wind: 11, gusts: 32 })), '52° · Mostly clear · Wind 11 mph, gusts 32', 'gusts that tint the line are named in it')
  assert.equal(weatherLine(day({ wind: 6, gusts: 30 })), '52° · Mostly clear · Wind 6 mph, gusts 30')
  assert.equal(weatherLine(day({ wind: 25, gusts: 31 })), '52° · Mostly clear · Wind 25 mph', 'gusts close to the wind add nothing')
})

test('the weather matters from 15 mph of wind, real rain or snow, or bitter cold', () => {
  assert.equal(weatherImpact(mild), null)
  assert.equal(weatherImpact(day({ wind: 14 })), null)
  assert.equal(weatherImpact(day({ wind: 15 })), 'some')
  assert.equal(weatherImpact(day({ wind: 20 })), 'high')
  assert.equal(weatherImpact(day({ gusts: 30 })), 'some', 'gusty on a calm day')
  assert.equal(weatherImpact(day({ code: 63, precip: 0.1, precipChance: 60 })), 'some')
  assert.equal(weatherImpact(day({ code: 63, precip: 0.4, precipChance: 80 })), 'high')
  assert.equal(weatherImpact(day({ code: 63, precip: 0.4, precipChance: 30 })), null, 'rain that probably will not come')
  assert.equal(weatherImpact(day({ code: 73, snow: 0.3, precip: 0.03, precipChance: 70 })), 'some')
  assert.equal(weatherImpact(day({ code: 75, snow: 1.2, precip: 0.12, precipChance: 90 })), 'high')
  assert.equal(weatherImpact(day({ code: 66, precip: 0.05, precipChance: 60 })), 'high', 'freezing rain')
  assert.equal(weatherImpact(day({ temp: 15 })), 'some')
  assert.equal(weatherImpact({ roof: 'dome' }), null)
  assert.equal(weatherImpact({ roof: 'open' }), null)
})

test('the icon follows the strongest factor, then the sky', () => {
  assert.equal(weatherIcon(mild), 'sun')
  assert.equal(weatherIcon(day({ code: 3 })), 'cloud')
  assert.equal(weatherIcon(day({ code: 63, precip: 0.5, precipChance: 90, wind: 16 })), 'rain', 'heavy rain outranks moderate wind')
  assert.equal(weatherIcon(day({ code: 63, precip: 0.2, precipChance: 90, wind: 24 })), 'wind')
  assert.equal(weatherIcon({ roof: 'dome' }), 'roof')
  assert.equal(weatherIcon({ roof: 'open' }), null)
  assert.equal(weatherIcon(day({ code: 63, precipChance: 5 })), 'cloud', 'rain that will probably not come')
})

test('what it means depends on the position', () => {
  const windy = day({ wind: 22, gusts: 34 })
  assert.equal(weatherAdvice(windy, 'QB'), 'Wind this strong cuts into deep passing.')
  assert.equal(weatherAdvice(windy, 'K'), 'Wind this strong makes long field goals harder.')
  assert.equal(weatherAdvice(windy, 'RB'), 'Weather like this tends to lean teams on the run.')
  assert.equal(weatherAdvice(windy, 'DEF'), 'Weather like this tends to keep scoring down, which helps a defense.')
  const wet = day({ code: 65, precip: 0.6, precipChance: 90 })
  assert.equal(weatherAdvice(wet, 'WR'), 'A wet ball tends to slow the passing game.')
  assert.equal(weatherAdvice(wet, 'K'), 'A wet field makes kicking harder.')
  assert.equal(weatherAdvice(mild, 'QB'), null)
  assert.equal(factorPhrase(day({ wind: 22, gusts: 34, code: 65, precip: 0.6, precipChance: 90 })), 'Wind 22 mph, gusts to 34 and heavy rain')
})

test('a sentence for the player sheet', () => {
  assert.equal(
    weatherSentence(day({ temp: 31, feelsLike: 22, code: 73, precipChance: 70, snow: 0.4, wind: 17, gusts: 29 })),
    'Forecast for the game at Lambeau Field: 31°F, feels like 22°F, snow (70% chance), wind 17 mph with gusts to 29.'
  )
  assert.equal(weatherSentence(mild), 'Forecast for the game at Lambeau Field: 52°F, mostly clear, wind 6 mph.')
  assert.equal(weatherSentence({ roof: 'dome', stadium: 'Ford Field' }), 'Played indoors at Ford Field, so the weather is no factor.')
  assert.equal(weatherSentence({ roof: 'retractable' }), 'Retractable roof, which usually closes in bad weather.')
  assert.equal(weatherSentence({ roof: 'open' }), null)
})

test('alerts are for starters who throw, catch or kick, in games still to come', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  const storm = day({ wind: 25, gusts: 38 })
  const game = (weather, kickoffISO = '2026-12-06T18:00:00Z') => ({ kickoffISO, matchup: 'vs MIA', weather })
  const roster = [
    { playerId: 'qb', name: 'Josh Allen', position: 'QB', starter: true, game: game(storm) },
    { playerId: 'k', name: 'Tyler Bass', position: 'K', starter: true, game: game(storm) },
    { playerId: 'rb', name: 'James Cook', position: 'RB', starter: true, game: game(storm) },
    { playerId: 'wr', name: 'Bench Receiver', position: 'WR', starter: false, game: game(storm) },
    { playerId: 'te', name: 'Breezy End', position: 'TE', starter: true, game: game(day({ wind: 16 })) },
    { playerId: 'wr2', name: 'Thursday Receiver', position: 'WR', starter: true, game: game(storm, '2026-11-27T01:15:00Z') },
    { playerId: 'qb2', name: 'Dome Passer', position: 'QB', starter: true, game: game({ roof: 'dome' }) },
    { playerId: 'bye', name: 'Bye Receiver', position: 'WR', starter: true, game: null }
  ]
  const alerts = weatherAlerts(roster, now)
  assert.equal(alerts.length, 1, 'one game')
  assert.deepEqual(alerts[0].players.map((player) => player.playerId), ['qb', 'k'])
  assert.deepEqual(weatherAlerts([], now), [])
})

// The forecast for one stadium, an hour apart from midnight on December 6.
const series = (hours) => {
  const start = Date.parse('2026-12-06T00:00:00Z') / 1000
  const time = hours.map((_, at) => start + at * 3600)
  const hourly = { time }
  for (const name of Object.keys(hours[0])) hourly[name] = hours.map((hour) => hour[name])
  return { hourly, index: new Map(time.map((value, at) => [value * 1000, at])) }
}
const hour = (changes = {}) => ({
  temperature_2m: 40, apparent_temperature: 34, precipitation_probability: 10, precipitation: 0, snowfall: 0, weather_code: 2, wind_speed_10m: 8, wind_gusts_10m: 14, ...changes
})

test("a game's window runs four hours from the kickoff hour", () => {
  const hours = Array.from({ length: 24 }, () => hour())
  hours[18] = hour({ temperature_2m: 38.4, apparent_temperature: 31.2 })
  hours[19] = hour({ wind_speed_10m: 19.6, wind_gusts_10m: 31, weather_code: 61, precipitation: 0.04, precipitation_probability: 55 })
  hours[20] = hour({ weather_code: 95, precipitation: 0.21, precipitation_probability: 70 })
  hours[21] = hour({ weather_code: 3, precipitation: 0.05 })
  hours[22] = hour({ wind_speed_10m: 40, weather_code: 75 })
  // 1:25 PM Eastern, which is 18:25 UTC, starts in the 18:00 hour.
  assert.deepEqual(summarize(series(hours), Date.parse('2026-12-06T18:25:00Z')), {
    temp: 38, feelsLike: 31, wind: 20, gusts: 31, precipChance: 70, precip: 0.3, snow: 0, code: 95
  })
})

test('a game outside the forecast has no summary, and the last hours count as far as they go', () => {
  const hours = Array.from({ length: 20 }, () => hour())
  assert.equal(summarize(series(hours), Date.parse('2026-12-07T01:00:00Z')), null, 'starts after the forecast ends')
  assert.equal(summarize(series(hours), NaN), null, 'no kickoff time yet')
  const late = summarize(series(hours), Date.parse('2026-12-06T18:00:00Z'))
  assert.equal(late.temp, 40, 'two of four hours are enough')
})

test('venues: home stadiums, neutral sites, and the games file on roofs', () => {
  const at = (home, venue = {}) => venueFor({ home: true, venue }, home)
  assert.equal(at('GB').roof, 'open')
  assert.equal(at('DET').roof, 'dome')
  assert.equal(at('DAL', { roof: '' }).roof, 'retractable')
  assert.equal(at('DAL', { roof: 'closed' }).roof, 'retractable', 'a retractable roof stays one whatever the file says')
  assert.equal(at('TEN', { roof: 'dome' }).roof, 'dome', 'a new dome the table does not know yet')
  assert.equal(at('GB', { name: 'Lambeau Field' }).stadium, 'Lambeau Field')
  const london = venueFor({ home: true, venue: { neutral: true, id: 'LON00', roof: 'outdoors' } }, 'JAX')
  assert.deepEqual([london.lat, london.roof], [51.556, 'open'])
  assert.equal(venueFor({ home: true, venue: { neutral: true, id: 'XYZ99' } }, 'JAX'), null, 'an unknown neutral site')
  assert.equal(at('XXX'), null)
})

test('the refresh gives every game its weather, in one request', () => {
  const { data, requests, status, log } = runRefresh()
  assert.equal(status, 0, log)
  const calls = requests.filter((url) => url.includes('api.open-meteo.com'))
  assert.equal(calls.length, 1)
  const query = new URL(calls[0]).searchParams
  assert.equal(query.get('latitude').split(',').length, 15, 'every open air stadium with a game in the next two weeks')
  assert.equal(query.get('forecast_days'), '14')
  assert.equal(query.get('timezone'), 'GMT')

  const game = (home) => data.schedule.games.find((entry) => entry.home === home)
  assert.deepEqual(game('CAR').weather, {
    roof: 'open', stadium: 'Bank of America Stadium', temp: 46, feelsLike: 38, wind: 22, gusts: 34, precipChance: 85, precip: 0.6, snow: 0, code: 63
  })
  assert.deepEqual(game('DET').weather, { roof: 'dome', stadium: 'Ford Field' })
  assert.deepEqual(game('DAL').weather, { roof: 'retractable', stadium: 'AT&T Stadium' })
  assert.equal(data.laterSchedules.find((week) => week.week === 10).games.find((entry) => entry.home === 'BUF').weather.stadium, 'Wembley Stadium')
  // Week 11 starts sixteen days out, past the forecast, so only roofs are known.
  const later = data.laterSchedules.find((week) => week.week === 11).games
  assert.ok(later.every((entry) => entry.weather && entry.weather.temp === undefined))

  for (const league of data.leagues) {
    const allen = league.roster.find((player) => player.name === 'Josh Allen')
    assert.deepEqual(allen.game.weather, game('CAR').weather, "each player's game carries its forecast")
    const waddle = league.roster.find((player) => player.name === 'Jaylen Waddle')
    assert.equal(waddle.game.weather.roof, 'dome')
  }
})

test('without the weather service the refresh still finishes, with roofs and no forecasts', () => {
  const run = runRefresh({ env: { MOCK_WEATHER_DOWN: '1' } })
  assert.equal(run.status, 0, run.log)
  assert.match(run.log, /Weather unavailable: Open-Meteo forecast returned HTTP 503/)
  const games = run.data.schedule.games
  assert.ok(games.every((game) => game.weather && game.weather.temp === undefined))
  assert.deepEqual(games.find((game) => game.home === 'DET').weather, { roof: 'dome', stadium: 'Ford Field' })
})

/** A refresh with the weather service down, after one that worked this many hours earlier. */
function afterOutage(hours, change = () => {}) {
  const now = '2026-11-03T16:00:00Z'
  const before = runRefresh({ now })
  assert.equal(before.status, 0, before.log)
  const file = path.join(before.dir, '.cache/open-meteo.json')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const url = new URL(saved.url)
  change(url.searchParams, saved.body)
  fs.writeFileSync(file, JSON.stringify({ url: url.href, body: saved.body }))
  const savedAt = new Date(Date.parse(now) - hours * 3600 * 1000)
  fs.utimesSync(file, savedAt, savedAt)
  const after = runRefresh({ now, dir: before.dir, env: { MOCK_WEATHER_DOWN: '1' } })
  assert.equal(after.status, 0, after.log)
  assert.equal(fs.statSync(file).mtimeMs, savedAt.getTime(), 'an old copy never looks new')
  const games = ({ data }) => [data.schedule, ...data.laterSchedules].flatMap((week) => week.games)
  return { before: games(before), after: games(after), log: after.log }
}
const forecast = (games) => games.filter((game) => game.weather?.temp !== undefined)

test('without the weather service, a forecast from earlier in the day stands in', () => {
  const { before, after, log } = afterOutage(20)
  assert.ok(forecast(before).length > 0)
  assert.deepEqual(after, before)
  assert.match(log, /using saved forecasts for 15 of 15 outdoor stadiums/)
})

test('a saved forecast goes to its own stadium, whatever else was asked for with it', () => {
  const { before, after, log } = afterOutage(5, (query, body) => {
    for (const name of ['latitude', 'longitude']) query.set(name, query.get(name).split(',').slice(1).join(','))
    body.shift()
  })
  assert.match(log, /using saved forecasts for 14 of 15/)
  assert.ok(forecast(after).length > 0)
  for (const game of forecast(after)) {
    assert.deepEqual(game, before.find((entry) => entry.home === game.home && entry.kickoffISO === game.kickoffISO))
  }
})

test('a saved forecast over a day old, or in other units, is not used', () => {
  assert.equal(forecast(afterOutage(25).after).length, 0)
  assert.equal(forecast(afterOutage(5, (query) => query.set('temperature_unit', 'celsius')).after).length, 0)
})
