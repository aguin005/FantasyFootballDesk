import fs from 'node:fs/promises'
import path from 'node:path'
import { getJSON } from './http.mjs'
import { severity } from '../../web/src/lib/weather.js'

/**
 * Game day weather for every outdoor game in the next two weeks, from Open-Meteo,
 * which is free, needs no key, and answers for every stadium in one request.
 *
 * Each game's forecast covers its window: four hourly readings from the kickoff
 * hour on, about as long as a game runs. The summary keeps the temperature at
 * kickoff, the strongest wind, the best chance of rain or snow, and how much
 * falls. web/src/lib/weather.js turns that into words and decides when it matters.
 *
 * Indoor games need no forecast, and neither do retractable roofs, which close
 * when the weather turns. Both are still marked, so the app can say so.
 */

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
// Open-Meteo counts a location asking for more than two weeks as two calls, so
// fourteen days keeps a refresh to one call per stadium.
export const FORECAST_DAYS = 14
const HOURLY = [
  'temperature_2m',
  'apparent_temperature',
  'precipitation_probability',
  'precipitation',
  'snowfall',
  'weather_code',
  'wind_speed_10m',
  'wind_gusts_10m'
]
const HOUR = 60 * 60 * 1000
const GAME_HOURS = 4
// Forecasts move hourly at most, and a refresh can run every ten minutes on game
// day. A local copy younger than this is used as it is.
const MAX_AGE_MS = 60 * 60 * 1000
// When a request fails, a forecast from earlier in the day beats none.
const FALLBACK_AGE_MS = 24 * HOUR
// Open-Meteo normally answers in well under a second, and now and then does not
// connect at all, which must not hold up the run. It gets two tries of this. The
// clock is only fair while nothing else runs: parsing the big files blocks for
// seconds, and an answer waiting behind that would count as late.
const TIMEOUT_MS = 4000
const CACHE = path.resolve('.cache/open-meteo.json')

// Home stadiums by team. Shared stadiums appear twice. Coordinates are the
// stadium itself, close enough for a forecast.
const HOME = {
  ARI: { lat: 33.528, lon: -112.263, roof: 'retractable' },
  ATL: { lat: 33.755, lon: -84.401, roof: 'retractable' },
  BAL: { lat: 39.278, lon: -76.623, roof: 'open' },
  BUF: { lat: 42.774, lon: -78.787, roof: 'open' },
  CAR: { lat: 35.226, lon: -80.853, roof: 'open' },
  CHI: { lat: 41.862, lon: -87.617, roof: 'open' },
  CIN: { lat: 39.095, lon: -84.516, roof: 'open' },
  CLE: { lat: 41.506, lon: -81.7, roof: 'open' },
  DAL: { lat: 32.748, lon: -97.093, roof: 'retractable' },
  DEN: { lat: 39.744, lon: -105.02, roof: 'open' },
  DET: { lat: 42.34, lon: -83.046, roof: 'dome' },
  GB: { lat: 44.501, lon: -88.062, roof: 'open' },
  HOU: { lat: 29.685, lon: -95.411, roof: 'retractable' },
  IND: { lat: 39.76, lon: -86.164, roof: 'retractable' },
  JAX: { lat: 30.324, lon: -81.637, roof: 'open' },
  KC: { lat: 39.049, lon: -94.484, roof: 'open' },
  LAC: { lat: 33.953, lon: -118.339, roof: 'dome' },
  LAR: { lat: 33.953, lon: -118.339, roof: 'dome' },
  LV: { lat: 36.091, lon: -115.184, roof: 'dome' },
  MIA: { lat: 25.958, lon: -80.239, roof: 'open' },
  MIN: { lat: 44.974, lon: -93.258, roof: 'dome' },
  NE: { lat: 42.091, lon: -71.264, roof: 'open' },
  NO: { lat: 29.951, lon: -90.081, roof: 'dome' },
  NYG: { lat: 40.814, lon: -74.074, roof: 'open' },
  NYJ: { lat: 40.814, lon: -74.074, roof: 'open' },
  PHI: { lat: 39.901, lon: -75.168, roof: 'open' },
  PIT: { lat: 40.447, lon: -80.016, roof: 'open' },
  SEA: { lat: 47.595, lon: -122.332, roof: 'open' },
  SF: { lat: 37.403, lon: -121.97, roof: 'open' },
  TB: { lat: 27.976, lon: -82.503, roof: 'open' },
  TEN: { lat: 36.166, lon: -86.771, roof: 'open' },
  WSH: { lat: 38.908, lon: -76.864, roof: 'open' }
}

// Games abroad and other neutral sites, by the stadium id nflverse gives them.
// One missing here simply gets no forecast.
const NEUTRAL = {
  LON00: { lat: 51.556, lon: -0.28, roof: 'open' },
  LON01: { lat: 51.456, lon: -0.342, roof: 'open' },
  LON02: { lat: 51.604, lon: -0.066, roof: 'open' },
  MUN01: { lat: 48.219, lon: 11.625, roof: 'open' },
  FRA00: { lat: 50.069, lon: 8.645, roof: 'retractable' },
  BER00: { lat: 52.515, lon: 13.239, roof: 'open' },
  MAD01: { lat: 40.453, lon: -3.688, roof: 'retractable' },
  PAR00: { lat: 48.924, lon: 2.36, roof: 'open' },
  MEX00: { lat: 19.303, lon: -99.15, roof: 'open' },
  SAO00: { lat: -23.545, lon: -46.474, roof: 'open' },
  RIO00: { lat: -22.912, lon: -43.23, roof: 'open' },
  MEL00: { lat: -37.82, lon: 144.983, roof: 'open' },
  DUB00: { lat: 53.361, lon: -6.251, roof: 'open' }
}

/**
 * Where a game is played and what covers the field, or null for a venue this
 * table does not know. The games file wins where it names a fixed dome or an
 * open bowl, which keeps a team that moves stadiums right before this table is
 * updated. Retractable roofs read open, closed or blank there, and the table
 * stands.
 */
export function venueFor(game, homeTeam) {
  const place = game.venue?.neutral ? NEUTRAL[game.venue.id] : HOME[homeTeam]
  if (!place) return null
  const listed = game.venue?.roof
  const roof = listed === 'dome' ? 'dome' : listed === 'outdoors' ? 'open' : place.roof
  return { ...place, roof, stadium: game.venue?.name || null }
}

/** Each schedule entry's venue, with the home team worked out from either side. */
function* entries(schedules) {
  for (const schedule of schedules) {
    for (const [team, game] of schedule || []) {
      yield { game, venue: venueFor(game, game.home ? team : game.opponent) }
    }
  }
}

const key = (venue) => `${venue.lat},${venue.lon}`

/**
 * Hourly forecasts for every open air venue with a game from a few hours ago to
 * two weeks out, by venue. When the request fails, forecasts saved in the past day
 * stand in. With none, games go without a forecast rather than stopping the run.
 */
export async function loadForecasts(schedules, now = Date.now()) {
  const venues = new Map()
  for (const { game, venue } of entries(schedules)) {
    const kickoff = Date.parse(game.kickoffISO)
    if (!venue || venue.roof !== 'open' || !Number.isFinite(kickoff)) continue
    if (kickoff < now - GAME_HOURS * HOUR || kickoff > now + FORECAST_DAYS * 24 * HOUR) continue
    venues.set(key(venue), venue)
  }
  if (venues.size === 0) return new Map()

  const list = [...venues.values()].sort((a, b) => key(a).localeCompare(key(b)))
  const url =
    `${FORECAST_URL}?latitude=${list.map((venue) => venue.lat).join(',')}` +
    `&longitude=${list.map((venue) => venue.lon).join(',')}` +
    `&hourly=${HOURLY.join(',')}` +
    '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch' +
    `&timeformat=unixtime&timezone=GMT&forecast_days=${FORECAST_DAYS}`

  try {
    const body = await cached(url, () => getJSON(url, { label: 'Open-Meteo forecast', retries: 2, timeoutMs: TIMEOUT_MS }))
    // One location answers with an object, several with a list in request order.
    const answers = Array.isArray(body) ? body : [body]
    if (answers.length !== list.length) throw new Error(`${answers.length} forecasts for ${list.length} stadiums`)
    const forecasts = new Map()
    list.forEach((venue, position) => {
      const hourly = answers[position]?.hourly
      if (!Array.isArray(hourly?.time)) return
      const index = new Map(hourly.time.map((time, at) => [time * 1000, at]))
      forecasts.set(key(venue), { hourly, index })
    })
    console.log(`Weather loaded for ${forecasts.size} outdoor stadiums`)
    return forecasts
  } catch (error) {
    const saved = await savedForecasts(url, list)
    if (saved.size > 0) {
      console.warn(`Weather request failed (${error.message}), using saved forecasts for ${saved.size} of ${list.length} outdoor stadiums`)
      return saved
    }
    console.warn(`Weather unavailable: ${error.message}`)
    return new Map()
  }
}

/**
 * Marks every game in a schedule with its weather: the roof alone indoors, and
 * for open air games the forecast summary once the game is close enough to have
 * one. Both teams' entries get the same summary. Safe to run twice.
 */
export function addWeather(schedule, forecasts) {
  for (const [team, game] of schedule || []) {
    const venue = venueFor(game, game.home ? team : game.opponent)
    if (!venue) continue
    const weather = { roof: venue.roof }
    if (venue.stadium) weather.stadium = venue.stadium
    if (venue.roof === 'open') {
      const series = forecasts.get(key(venue))
      const summary = series && summarize(series, Date.parse(game.kickoffISO))
      if (summary) Object.assign(weather, summary)
    }
    game.weather = weather
  }
  return schedule
}

/** The forecast over one game's window, or null when it starts outside the forecast. */
export function summarize({ hourly, index }, kickoff) {
  if (!Number.isFinite(kickoff)) return null
  const start = Math.floor(kickoff / HOUR) * HOUR
  const hours = []
  for (let offset = 0; offset < GAME_HOURS; offset++) {
    const at = index.get(start + offset * HOUR)
    if (at != null) hours.push(at)
  }
  if (index.get(start) == null) return null

  const values = (name) => hours.map((at) => hourly[name]?.[at]).filter((value) => Number.isFinite(value))
  const first = (name) => {
    const value = hourly[name]?.[hours[0]]
    return Number.isFinite(value) ? value : null
  }
  const most = (name) => {
    const list = values(name)
    return list.length ? Math.max(...list) : null
  }
  const total = (name) => {
    const list = values(name)
    return list.length ? list.reduce((sum, value) => sum + value, 0) : null
  }
  const round = (value, digits = 0) => (value == null ? null : Number(value.toFixed(digits)))
  const codes = values('weather_code')

  const temp = round(first('temperature_2m'))
  if (temp == null) return null
  return {
    temp,
    feelsLike: round(first('apparent_temperature')),
    wind: round(most('wind_speed_10m')),
    gusts: round(most('wind_gusts_10m')),
    precipChance: round(most('precipitation_probability')),
    precip: round(total('precipitation'), 2),
    snow: round(total('snowfall'), 1),
    code: codes.length ? codes.reduce((worst, code) => (severity(code) > severity(worst) ? code : worst)) : null
  }
}

/**
 * The last saved forecasts for these stadiums, when a request fails. The saved
 * request can cover other stadiums, so each is matched by its coordinates. A copy
 * asking for different readings or units, or over a day old, is not used.
 */
async function savedForecasts(url, list) {
  const forecasts = new Map()
  try {
    const stat = await fs.stat(CACHE)
    if (Date.now() - stat.mtimeMs > FALLBACK_AGE_MS) return forecasts
    const saved = JSON.parse(await fs.readFile(CACHE, 'utf8'))
    const split = (address) => {
      const { searchParams } = new URL(address)
      const lat = searchParams.get('latitude').split(',')
      const lon = searchParams.get('longitude').split(',')
      searchParams.delete('latitude')
      searchParams.delete('longitude')
      return { keys: lat.map((value, at) => `${value},${lon[at]}`), rest: searchParams.toString() }
    }
    const { keys, rest } = split(saved.url)
    const answers = Array.isArray(saved.body) ? saved.body : [saved.body]
    if (rest !== split(url).rest || answers.length !== keys.length) return forecasts
    for (const venue of list) {
      const hourly = answers[keys.indexOf(key(venue))]?.hourly
      if (!Array.isArray(hourly?.time)) continue
      forecasts.set(key(venue), { hourly, index: new Map(hourly.time.map((time, at) => [time * 1000, at])) })
    }
  } catch {
    // No usable copy.
  }
  return forecasts
}

/** The answer for this exact request, from a local copy under an hour old. */
async function cached(url, load) {
  try {
    const stat = await fs.stat(CACHE)
    if (Date.now() - stat.mtimeMs < MAX_AGE_MS) {
      const saved = JSON.parse(await fs.readFile(CACHE, 'utf8'))
      if (saved.url === url) return saved.body
    }
  } catch {
    // No copy yet.
  }
  const body = await load()
  await fs.mkdir(path.dirname(CACHE), { recursive: true })
  await fs.writeFile(CACHE, JSON.stringify({ url, body }))
  return body
}
