import { GAME_MS, remainingShare } from './matchup.js'
import { winChance } from './prep.js'
import { clamp, lerp } from './spring.js'
import { clockTime, localDayKey, weekday } from './format.js'

// Kickoffs this close together share a stop: 4:05 with 4:25, and Monday's two games.
const TOGETHER_MS = 60 * 60 * 1000
// Closer than this is no lead. It would read 0.0.
const LEVEL = 0.05

/**
 * The rest of the week if every projection holds, or null when nothing is left to
 * play, or no kickoff or no projection is known.
 *
 * It is the same arithmetic as the card: a game adds its share of the projection as
 * it is played, and the win chance is the app's own for the two lineups at that
 * moment. So it sets off from the real score and the real chance, and ends on the
 * projected ones. The other side is the lineup they will most likely play, which is
 * what the chance has always counted.
 *
 * stops are the kickoffs still to come, in order, with who plays in each.
 */
export function forecast(matchup, theirRows = matchup?.them.rows) {
  if (!matchup || matchup.final || matchup.me.left + matchup.them.left === 0) return null
  const { asOf } = matchup
  const sides = { me: { ...matchup.me }, them: { ...matchup.them, rows: theirRows } }

  const waiting = []
  for (const side of ['me', 'them']) {
    for (const row of sides[side].rows) {
      const kickoff = Date.parse(row.player.game?.kickoffISO)
      // Without a kickoff time there is no telling when they play, so they stay to play.
      if (row.remaining > 0 && Number.isFinite(kickoff)) waiting.push({ side, row, kickoff, from: Math.max(asOf, kickoff) })
    }
  }
  // Nor is there anything to foresee when the projections did not come.
  if (!waiting.some(({ row }) => row.player.projected)) return null
  waiting.sort((a, b) => a.kickoff - b.kickoff)

  const stops = []
  for (const { side, row, kickoff, from } of waiting) {
    let stop = stops.at(-1)
    if (!stop || from - stop.from > TOGETHER_MS) {
      stop = { from, to: 0, live: true, kickoff: null, me: [], them: [] }
      stops.push(stop)
    }
    // A stop is named for its first game still to start, or Live once all have.
    if (kickoff > asOf) {
      stop.live = false
      stop.kickoff ??= kickoff
    }
    stop.to = Math.max(stop.to, kickoff + GAME_MS)
    stop[side].push(row)
  }
  // A late finish runs into the next kickoff, and time only goes forward.
  stops.forEach((stop, index) => (stop.to = Math.min(stop.to, stops[index + 1]?.from ?? Infinity)))

  const lead = matchup.me.carried - matchup.them.carried
  /** Both sides at a moment: the score, how many are still to play, and each row's share left. */
  const at = (time) => {
    const play = ({ score, rows }) => {
      let left = 0
      const then = rows.map((row) => {
        if (!row.remaining) return row
        const remaining = Math.min(row.remaining, remainingShare(row.player, time))
        score += (row.player.projected ?? 0) * (row.remaining - remaining)
        if (remaining > 0) left++
        return { ...row, remaining }
      })
      return { score, left, rows: then }
    }
    return { time, me: play(sides.me), them: play(sides.them) }
  }
  const chanceAt = ({ me, them }) => winChance(me.rows, them.rows, lead)

  return { asOf, stops, at, chanceAt, turns: turns(stops, at) }
}

/** The moments the lead changes hands, each with who takes it. */
function turns(stops, at) {
  const found = []
  let holder = 0
  stops.forEach((stop, index) => {
    for (let step = index ? 1 : 0; step <= 40; step++) {
      const time = stop.from + ((stop.to - stop.from) * step) / 40
      const { me, them } = at(time)
      const by = me.score - them.score
      const now = Math.abs(by) < LEVEL ? 0 : Math.sign(by)
      if (!now || now === holder) continue
      if (holder) found.push({ time, mine: now > 0 })
      holder = now
    }
  })
  return found
}

/** A share of the whole track, 0 to 1, as a moment. places is where each stop is on it. */
export function timeAt(stops, places, share) {
  const found = places.findIndex((place) => share <= place.to)
  const index = found < 0 ? stops.length - 1 : found
  const { from, to } = places[index]
  return { index, time: lerp(stops[index].from, stops[index].to, clamp((share - from) / (to - from), 0, 1)) }
}

/** The other way around: a moment as a share of the track. */
export function shareAt(stops, places, time) {
  const found = stops.findIndex((stop) => time <= stop.to)
  const index = found < 0 ? stops.length - 1 : found
  const { from, to } = stops[index]
  return lerp(places[index].from, places[index].to, clamp((time - from) / (to - from), 0, 1))
}

// A portrait in its ring, and the least of each in a pile that still tells them apart.
const FACE = 36
const STEP = 42
const LEAST_STEP = 15
const ROOM = 14

/**
 * How a track of this many pixels is shared out. Every stop gets what its players
 * need and an even part of what is left over. Short of room the players stand
 * closer, and the last ones in a pile that is still too wide become a number.
 * places are in shares of the track.
 */
export function layOut(stops, width) {
  const most = stops.map((stop) => Math.max(stop.me.length, stop.them.length, 1))
  const wanted = most.map((count) => FACE + (count - 1) * STEP + ROOM)
  const least = Math.min(FACE + 4, width / stops.length)
  const spare = width - wanted.reduce((sum, value) => sum + value, 0)
  const above = wanted.reduce((sum, value) => sum + value - least, 0)
  const even = width / stops.length
  const widths = wanted.every((value) => value <= even)
    ? wanted.map(() => even)
    : spare >= 0
      ? wanted.map((value) => value + spare / stops.length)
      : wanted.map((value) => least + (above ? ((width - least * stops.length) * (value - least)) / above : 0))

  let from = 0
  return widths.map((wide, index) => {
    const room = Math.max(0, wide - FACE - 4)
    const step = most[index] > 1 ? Math.min(STEP, Math.max(LEAST_STEP, room / (most[index] - 1))) : STEP
    const place = { from: from / width, to: (from + wide) / width, step, fits: 1 + Math.floor((room + 0.01) / step) }
    from += wide
    return place
  })
}

/** The players a pile has room for, and how many more there are. */
export function pile(rows, fits) {
  if (rows.length <= fits) return { shown: rows, more: 0 }
  return { shown: rows.slice(0, Math.max(0, fits - 1)), more: rows.length - Math.max(0, fits - 1) }
}

/**
 * A caption for every stop, as long as there is room for beside its neighbors. The
 * day is named where it changes. measure gives a text's width in pixels.
 */
export function captions(stops, places, width, measure, now) {
  const gap = 7
  const options = stops.map((stop, index) => {
    if (stop.live) return ['Live', '']
    const iso = new Date(stop.kickoff).toISOString()
    const before = (index && stops[index - 1].kickoff) || now
    const time = clockTime(iso)
    const short = /:00/.test(time) ? time.replace(':00', '') : time.replace(/\s?[AP]M$/i, '')
    if (localDayKey(iso) === localDayKey(new Date(before).toISOString())) return [time, short, '']
    const day = weekday(iso, 'short')
    return [`${day} ${time}`, `${day} ${short}`, day, '']
  })
  const picked = options.map(() => 0)
  const boxes = () =>
    options.map((texts, index) => {
      const wide = measure(texts[picked[index]])
      const middle = ((places[index].from + places[index].to) / 2) * width
      // The first and the last may lean out a little, as far as the knob does.
      const left = clamp(middle - wide / 2, -12, Math.max(-12, width + 12 - wide))
      return { text: texts[picked[index]], left, right: left + wide }
    })
  for (;;) {
    const all = boxes()
    const filled = all.map((box, index) => ({ ...box, index })).filter((box) => box.text)
    const clash = filled.findIndex((box, index) => index && box.left < filled[index - 1].right + gap)
    if (clash < 0) return all
    // The longer of the two gives way, and of two alike the later one.
    const [a, b] = [filled[clash - 1], filled[clash]]
    picked[a.right - a.left > b.right - b.left ? a.index : b.index]++
  }
}
