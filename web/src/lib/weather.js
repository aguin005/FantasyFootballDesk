/**
 * Game day weather, in words. The refresh fetches a forecast for every outdoor
 * stadium with a game in the next two weeks and keeps a summary of each game's
 * window, from kickoff to about the final whistle. This module names the
 * conditions, writes the short lines the app shows, and says when the weather is
 * strong enough to matter for fantasy.
 *
 * A game's weather is one of:
 *   { roof: 'dome' }                      played indoors
 *   { roof: 'retractable' }               a roof that closes in bad weather
 *   { roof: 'open' }                      outdoors, too far out for a forecast
 *   { roof: 'open', temp, feelsLike, wind, gusts, precipChance, precip, snow, code }
 * Temperatures are Fahrenheit at kickoff, wind and gusts the strongest in mph,
 * the chance of rain or snow the highest in percent, and rain and snow the totals
 * in inches over the game. stadium names the venue where the schedule has one.
 */

// WMO weather codes, as Open-Meteo reports them, from mildest to worst. The rank
// picks the worst hour of a game, so a storm at halftime is not hidden by a dry
// kickoff.
export function condition(code) {
  if (code == null || !Number.isFinite(code)) return null
  if (code >= 95) return { kind: 'storm', label: 'Thunderstorms', rank: 9 }
  if (code === 85 || code === 86) return { kind: 'snow', label: code === 86 ? 'Heavy snow showers' : 'Snow showers', rank: 8 }
  if (code >= 71 && code <= 77) return { kind: 'snow', label: code === 75 ? 'Heavy snow' : code === 71 ? 'Light snow' : 'Snow', rank: 8 }
  if (code === 56 || code === 57 || code === 66 || code === 67) {
    return { kind: 'ice', label: code < 60 ? 'Freezing drizzle' : 'Freezing rain', rank: 7 }
  }
  if (code >= 80 && code <= 82) return { kind: 'rain', label: code === 82 ? 'Heavy showers' : 'Showers', rank: 6 }
  if (code >= 61 && code <= 65) return { kind: 'rain', label: code === 65 ? 'Heavy rain' : code === 61 ? 'Light rain' : 'Rain', rank: 6 }
  if (code >= 51 && code <= 55) return { kind: 'rain', label: 'Drizzle', rank: 5 }
  if (code === 45 || code === 48) return { kind: 'fog', label: 'Fog', rank: 4 }
  if (code === 3) return { kind: 'cloud', label: 'Cloudy', rank: 3 }
  if (code === 2) return { kind: 'partly', label: 'Partly cloudy', rank: 2 }
  if (code === 1) return { kind: 'clear', label: 'Mostly clear', rank: 1 }
  return { kind: 'clear', label: 'Clear', rank: 0 }
}

/** How bad a weather code is, for picking the worst hour of a game. */
export function severity(code) {
  return condition(code)?.rank ?? -1
}

const WET = ['rain', 'snow', 'ice', 'storm']

/**
 * The sky to show for a game. The weather code comes from one forecast model's
 * worst hour, while the chance of rain or snow comes from many, so a code can
 * call for drizzle that the chance puts at 1%. Under a 20% chance the sky reads
 * as cloudy instead.
 */
export function sky(weather) {
  const named = condition(weather?.code)
  if (named && WET.includes(named.kind) && weather.precipChance != null && weather.precipChance < 20) return condition(3)
  return named
}

/** True when a game has a forecast to show, rather than a roof or nothing yet. */
export function hasForecast(weather) {
  return weather?.roof === 'open' && weather.temp != null
}

// Rain or snow counts once it is more likely than not. Without a chance on
// file, the amount alone decides.
const likely = (weather) => weather.precipChance == null || weather.precipChance >= 50

/**
 * What stands out about a game's weather, strongest first. Each factor has a key
 * for its icon and advice and a few words for the screen. Mild weather has none.
 */
export function weatherFactors(weather) {
  if (!hasForecast(weather)) return []
  const factors = []
  const kind = sky(weather)?.kind
  if (weather.wind >= 15) {
    const gusts = weather.gusts >= weather.wind + 10 ? `, gusts to ${weather.gusts}` : ''
    factors.push({ key: 'wind', strong: weather.wind >= 20, text: `Wind ${weather.wind} mph${gusts}` })
  } else if (weather.gusts >= 30) {
    factors.push({ key: 'wind', strong: false, text: `Gusts to ${weather.gusts} mph` })
  }
  if (weather.snow >= 0.2 && likely(weather)) {
    factors.push({ key: 'snow', strong: weather.snow >= 1, text: weather.snow >= 1 ? 'Heavy snow' : 'Snow' })
  } else if (kind === 'ice' && likely(weather)) {
    factors.push({ key: 'ice', strong: true, text: 'Freezing rain' })
  } else if (weather.precip >= 0.1 && likely(weather)) {
    factors.push({ key: 'rain', strong: weather.precip >= 0.4, text: weather.precip >= 0.4 ? 'Heavy rain' : 'Rain' })
  }
  if (kind === 'storm' && likely(weather)) factors.push({ key: 'storm', strong: false, text: 'Thunderstorms' })
  if (weather.temp <= 15) factors.push({ key: 'cold', strong: false, text: `${weather.temp}°F` })
  return factors.sort((a, b) => Number(b.strong) - Number(a.strong))
}

/**
 * high when the weather is strong enough to change how a game is played, some
 * when it might, and null for a normal day, a roof, or no forecast yet.
 *
 * The lines follow what tends to move scoring. Sustained wind around 20 mph cuts
 * into deep passing and long field goals, and 15 is where it starts to show.
 * Heavy rain and real snow slow the passing game and lean teams on the run.
 * Bitter cold mostly shows up in kicking.
 */
export function weatherImpact(weather) {
  const factors = weatherFactors(weather)
  if (factors.length === 0) return null
  return factors.some((factor) => factor.strong) ? 'high' : 'some'
}

/** The icon for a game's weather: the strongest factor, else the sky. */
export function weatherIcon(weather) {
  if (!weather) return null
  if (weather.roof === 'dome' || weather.roof === 'retractable') return 'roof'
  if (!hasForecast(weather)) return null
  const factor = weatherFactors(weather)[0]
  if (factor) return { wind: 'wind', snow: 'snow', ice: 'snow', rain: 'rain', storm: 'storm', cold: 'cold' }[factor.key]
  const kind = sky(weather)?.kind
  return { clear: 'sun', partly: 'partlyCloudy', cloud: 'cloud', fog: 'fog', rain: 'rain', snow: 'snow', ice: 'snow', storm: 'storm' }[kind] || 'cloud'
}

/**
 * One short line for a game: "38° · Rain 70% · Wind 18 mph", "Indoors" or
 * "Retractable roof". Null when there is nothing to say yet.
 */
export function weatherLine(weather) {
  if (!weather) return null
  if (weather.roof === 'dome') return 'Indoors'
  if (weather.roof === 'retractable') return 'Retractable roof'
  if (!hasForecast(weather)) return null
  const named = sky(weather)
  const parts = [`${weather.temp}°`]
  if (named) parts.push(WET.includes(named.kind) && weather.precipChance != null ? `${named.label} ${weather.precipChance}%` : named.label)
  // Gusts are named when they stand well above the wind, which is when they
  // are the reason a line is tinted.
  const gusts = weather.gusts >= 30 && weather.gusts >= weather.wind + 10 ? `, gusts ${weather.gusts}` : ''
  if (weather.wind >= 10 || gusts) parts.push(`Wind ${weather.wind} mph${gusts}`)
  return parts.join(' · ')
}

const PASSING = new Set(['QB', 'WR', 'TE'])

/**
 * What the weather means for one player, or null when it means little. Wind
 * and wet weather hurt passing and kicking, push teams toward the run, and keep
 * scoring down, which suits a defense.
 */
export function weatherAdvice(weather, position) {
  const factor = weatherFactors(weather)[0]
  if (!factor) return null
  const wet = WET.includes(factor.key)
  if (factor.key === 'cold') {
    return position === 'K' ? 'Bitter cold shortens kicks.' : PASSING.has(position) ? 'Bitter cold can make the ball hard to throw and catch.' : null
  }
  if (position === 'K') return factor.key === 'wind' ? 'Wind this strong makes long field goals harder.' : 'A wet field makes kicking harder.'
  if (PASSING.has(position)) {
    if (factor.key === 'wind') return 'Wind this strong cuts into deep passing.'
    return wet ? 'A wet ball tends to slow the passing game.' : null
  }
  if (position === 'RB') return 'Weather like this tends to lean teams on the run.'
  if (position === 'DEF') return 'Weather like this tends to keep scoring down, which helps a defense.'
  return null
}

/** True for the positions bad weather hurts: passers, catchers and kickers. */
export function weatherHurts(position) {
  return PASSING.has(position) || position === 'K'
}

/**
 * The forecast as a sentence, for a player's sheet: "Forecast for kickoff at
 * Highmark Stadium: 38°F, feels like 31°F, rain likely (70%), wind 18 mph with
 * gusts to 29."
 */
export function weatherSentence(weather) {
  if (!weather) return null
  const at = weather.stadium ? ` at ${weather.stadium}` : ''
  if (weather.roof === 'dome') return `Played indoors${at}, so the weather is no factor.`
  if (weather.roof === 'retractable') return `Retractable roof${at}, which usually closes in bad weather.`
  if (!hasForecast(weather)) return null
  const named = sky(weather)
  const parts = [`${weather.temp}°F`]
  if (weather.feelsLike != null && Math.abs(weather.feelsLike - weather.temp) >= 5) parts.push(`feels like ${weather.feelsLike}°F`)
  if (named) {
    const label = named.label.toLowerCase()
    parts.push(WET.includes(named.kind) && weather.precipChance != null ? `${label} (${weather.precipChance}% chance)` : label)
  }
  if (weather.wind != null) {
    const gusts = weather.gusts >= weather.wind + 10 ? ` with gusts to ${weather.gusts}` : ''
    parts.push(`wind ${weather.wind} mph${gusts}`)
  }
  return `Forecast for the game${at}: ${parts.join(', ')}.`
}

/**
 * Starters whose games still to come look bad enough to plan around: passers,
 * catchers and kickers facing high impact weather. One entry per game, earliest
 * first, with the starters in it.
 */
export function weatherAlerts(roster = [], now = Date.now()) {
  const games = new Map()
  for (const player of roster) {
    const weather = player.game?.weather
    if (!player.starter || !weatherHurts(player.position) || weatherImpact(weather) !== 'high') continue
    const kickoff = Date.parse(player.game.kickoffISO)
    if (!Number.isFinite(kickoff) || kickoff <= now) continue
    // Two starters in one game share its kickoff and its forecast.
    const key = [player.game.kickoffISO, weather.stadium, weather.temp, weather.wind].join('|')
    if (!games.has(key)) games.set(key, { kickoff, game: player.game, weather, players: [] })
    games.get(key).players.push(player)
  }
  return [...games.values()].sort((a, b) => a.kickoff - b.kickoff)
}

/** "Wind 22 mph, gusts to 34 and heavy rain", the factors of one game in a phrase. */
export function factorPhrase(weather) {
  const texts = weatherFactors(weather).map((factor, index) => (index === 0 ? factor.text : factor.text.toLowerCase()))
  if (texts.length <= 1) return texts[0] || ''
  return `${texts.slice(0, -1).join(', ')} and ${texts[texts.length - 1]}`
}
