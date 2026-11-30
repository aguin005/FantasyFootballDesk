// Temporary: runs the weather code against live Open-Meteo and the real games file.
import { LAST_WEEK, loadSchedule, weekSchedule } from './scripts/lib/schedule.mjs'
import { addWeather, loadForecasts } from './scripts/lib/weather.mjs'
import { weatherImpact, weatherLine, weatherSentence } from './web/src/lib/weather.js'

const raw = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=42.774,44.501&longitude=-78.787,-88.062&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timeformat=unixtime&timezone=GMT&forecast_days=14')).json()
console.log('array?', Array.isArray(raw), 'answers', raw.length)
console.log('units', JSON.stringify(raw[0].hourly_units))
console.log('hours', raw[0].hourly.time.length, 'first', new Date(raw[0].hourly.time[0] * 1000).toISOString(), 'last', new Date(raw[0].hourly.time.at(-1) * 1000).toISOString())
const nulls = Object.fromEntries(Object.entries(raw[0].hourly).map(([name, list]) => [name, list.filter((value) => value == null).length]))
console.log('nulls', JSON.stringify(nulls))

const schedules = []
for (let week = 12; week <= LAST_WEEK; week++) schedules.push([week, await loadSchedule(2026, week)])
const now = Date.now()
const upcoming = schedules.filter(([, map]) => [...map.values()].some((game) => Date.parse(game.kickoffISO) > now - 4 * 3600e3))
const forecasts = await loadForecasts(upcoming.map(([, map]) => map))
for (const [week, map] of upcoming.slice(0, 3)) {
  addWeather(map, forecasts)
  console.log(`\nWeek ${week}`)
  for (const game of weekSchedule(map, week).games) {
    const line = weatherLine(game.weather) || '(no forecast)'
    console.log(`${game.away}@${game.home} ${game.kickoffISO} ${line} ${weatherImpact(game.weather) || ''} ${JSON.stringify(game.weather)}`)
  }
}
const sample = upcoming[0][1].get('BUF') || upcoming[0][1].get('GB')
if (sample) console.log('\n' + weatherSentence(sample.weather))
