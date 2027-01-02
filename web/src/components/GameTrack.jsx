import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Portrait from './Portrait.jsx'
import { takeFinger } from '../lib/drag.js'
import { captions, layOut, pile, shareAt, timeAt } from '../lib/forecast.js'
import { clockTime, formatPoints, weekday } from '../lib/format.js'
import { chanceLabel } from '../lib/prep.js'
import { clamp, spring } from '../lib/spring.js'

// How far a finger goes before it is a drag and not a tap.
const DRAG_PX = 4
// How long the knob stays after a tap played part of the day, and after an arrow key.
const TAP_STAY_MS = 2600
const KEY_STAY_MS = 8000
// Past either end it gives a little, like a list does.
const GIVE = 0.04
const FIVE_MINUTES = 5 * 60 * 1000

/**
 * The time track on a matchup: who of both sides still plays, at their kickoffs.
 * Sliding along it plays the rest of the week forward, as far as the projections
 * know it, and letting go returns to the real score.
 *
 * The forecast is drawn straight into the card, into the places it keeps for it
 * (see Real in Matchup.jsx), so a drag renders nothing. The real numbers stay where
 * they are underneath, hidden as long as the card is marked is-away.
 */
export default function GameTrack({ plan, now, card, moving, onUsed }) {
  const track = useRef(null)
  const [width, setWidth] = useState(0)
  const { stops, turns } = plan
  const places = useMemo(() => (width ? layOut(stops, width) : null), [stops, width])
  const labels = useMemo(() => (places ? captions(stops, places, width, textWidth, now) : []), [stops, places, width, now])

  useLayoutEffect(() => {
    const line = track.current.querySelector('.track-line')
    const measure = () => setWidth(line.clientWidth)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(line)
    return () => watcher.disconnect()
  }, [])

  const latest = useRef({})
  latest.current = { plan, places, width, now, onUsed }
  const pen = useRef(null)
  const knob = useRef(null)
  knob.current ??= spring((share) => pen.current?.draw(share), { stiffness: 150, damping: 21, rest: 0.0004 })

  // Everything a move writes to is looked up here, before a finger comes.
  useLayoutEffect(() => {
    if (!places) return
    pen.current = drawing(track.current, card.current, latest)
    knob.current.stop()
    pen.current.draw(knob.current.at)
    if (knob.current.at !== knob.current.to) knob.current.go(knob.current.to)
  }, [plan, places, now, card])

  useEffect(() => {
    const node = track.current
    const root = card.current
    let drag = null
    let timer = 0
    let frame = 0
    let box = null

    const shareOf = (x) => (x - box.left) / box.width
    const held = (share) => (share < 0 ? Math.max(-GIVE, share * 0.25) : share > 1 ? Math.min(1 + GIVE, 1 + (share - 1) * 0.25) : share)
    const home = () => {
      clearTimeout(timer)
      if (knob.current.to !== 0 || knob.current.at !== 0) knob.current.go(0)
    }
    const follow = (time) => {
      // Taken hold of beside the knob, the knob catches up with the finger.
      drag.gap *= Math.exp(-(time - drag.seen) / 65)
      drag.seen = time
      if (Math.abs(drag.gap) < 0.002) drag.gap = 0
      frame = drag.gap ? requestAnimationFrame(follow) : 0
      knob.current.set(held(drag.share + drag.gap))
    }
    const down = (event) => {
      if (drag) {
        // A second finger is no slide.
        if (event.pointerId !== drag.id) end()
        return
      }
      if (!node.contains(event.target)) {
        home()
        return
      }
      if (event.button > 0 || !latest.current.places) return
      clearTimeout(timer)
      box = node.querySelector('.track-line').getBoundingClientRect()
      drag = { id: event.pointerId, x: event.clientX, share: shareOf(event.clientX), gap: 0, seen: 0, on: false }
      node.classList.add('is-held')
      node.setPointerCapture?.(event.pointerId)
    }
    const move = (event) => {
      if (event.pointerId !== drag?.id) return
      drag.share = shareOf(event.clientX)
      if (!drag.on) {
        if (Math.abs(event.clientX - drag.x) < DRAG_PX) return
        drag.on = true
        drag.gap = knob.current.at - drag.share
        drag.seen = event.timeStamp
        takeFinger()
        latest.current.onUsed?.()
      }
      if (!frame) frame = requestAnimationFrame(follow)
    }
    const end = () => {
      cancelAnimationFrame(frame)
      frame = 0
      drag = null
      node.classList.remove('is-held')
      knob.current.go(0, 0)
    }
    const up = (event) => {
      if (event.pointerId !== drag?.id) return
      const { on, share } = drag
      const { places } = latest.current
      end()
      if (on || event.type === 'pointercancel' || !places) return
      // A tap plays that part of the week, waits, and comes back.
      const place = places.find(({ to }) => share <= to) || places.at(-1)
      latest.current.onUsed?.()
      knob.current.go(place.to, 0)
      timer = setTimeout(home, TAP_STAY_MS)
    }
    const key = (event) => {
      const { places } = latest.current
      if (!places) return
      const { to } = knob.current
      const by = 0.25 / places.length
      const next = { ArrowRight: to + by, ArrowUp: to + by, ArrowLeft: to - by, ArrowDown: to - by, PageUp: to + 4 * by, PageDown: to - 4 * by, Home: 0, End: 1, Escape: 0 }[event.key]
      if (next === undefined) return
      event.preventDefault()
      latest.current.onUsed?.()
      knob.current.go(clamp(next, 0, 1))
      clearTimeout(timer)
      timer = setTimeout(home, KEY_STAY_MS)
    }
    // A phone turned around in the middle has the track somewhere else.
    const turned = () => (drag ? end() : home())
    const hidden = () => document.hidden && turned()
    // Safari would still start to scroll when a sideways finger turns up or down.
    const keep = (event) => drag?.on && event.cancelable && event.preventDefault()

    window.addEventListener('pointerdown', down, true)
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', up)
    node.addEventListener('pointercancel', up)
    node.addEventListener('touchmove', keep, { passive: false })
    node.addEventListener('keydown', key)
    node.addEventListener('blur', home)
    window.addEventListener('resize', turned)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      knob.current.stop()
      root.classList.remove('is-away')
      window.removeEventListener('pointerdown', down, true)
      node.removeEventListener('pointermove', move)
      node.removeEventListener('pointerup', up)
      node.removeEventListener('pointercancel', up)
      node.removeEventListener('touchmove', keep)
      node.removeEventListener('keydown', key)
      node.removeEventListener('blur', home)
      window.removeEventListener('resize', turned)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [card])

  return (
    <div
      className={moving ? 'track is-nudging' : 'track'}
      ref={track}
      role="slider"
      tabIndex={0}
      aria-label="Play the rest of the week forward, by projection"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
    >
      <div className="track-line">
        <span className="track-fill" />
        {places?.slice(1).map((place, index) => (
          <span key={index} className="track-tick" style={{ left: `${place.from * 100}%` }} />
        ))}
        {places &&
          turns.map(({ time, mine }) => (
            <span key={time} className={mine ? 'track-turn' : 'track-turn is-lost'} style={{ left: `${shareAt(stops, places, time) * 100}%` }} />
          ))}
        {places?.map((place, index) => (
          <span key={index} className="track-stop" style={{ left: `${((place.from + place.to) / 2) * 100}%`, '--step': `${place.step}px` }}>
            <Faces rows={stops[index].me} side="me" fits={place.fits} />
            <Faces rows={stops[index].them} side="them" fits={place.fits} />
          </span>
        ))}
        {labels.map(({ text, left }, index) => (
          <span key={index} className={text === 'Live' ? 'track-time is-live' : 'track-time'} style={{ transform: `translateX(${left}px)` }}>
            {text}
          </span>
        ))}
        <span className="track-knob">
          <span />
        </span>
      </div>
    </div>
  )
}

function Faces({ rows, side, fits }) {
  const { shown, more } = pile(rows, fits)
  return (
    <span className={side === 'me' ? 'track-faces' : 'track-faces is-them'}>
      {shown.map(({ player }) => (
        <span key={player.playerId} className="track-face" data-id={player.playerId} data-side={side}>
          <Portrait player={player} size="sm" />
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="16.75" pathLength="1" />
          </svg>
        </span>
      ))}
      {more > 0 && <span className="track-face is-more">+{more}</span>}
    </span>
  )
}

let pencil = null
/** How wide a caption is, in its own type. */
function textWidth(text, type = '600 12px') {
  pencil ??= document.createElement('canvas').getContext('2d')
  pencil.font = `${type} ${getComputedStyle(document.body).fontFamily}`
  return pencil.measureText(text).width
}

const shortName = ({ player }) => {
  if (player.position === 'DEF') return `${player.team} D/ST`
  const name = String(player.name || '')
  return name.split(' ').slice(1).join(' ') || name
}
const naming = (rows, most) => (rows.length > most ? `${shortName(rows[0])} and ${rows.length - 1} more` : rows.map(shortName).join(' and '))

/** Who plays in a stop, by name as far as there is room. */
function playing({ me, them }, room) {
  const say = (most) =>
    me.length ? `${naming(me, most)}${them.length ? `, against ${naming(them, most)}` : ', none of theirs left'}` : `Only theirs: ${naming(them, most)}`
  const counts = `${me.length ? `${me.length} of yours` : 'None of yours'}, ${them.length || 'none'} of theirs`
  return [say(2), say(1)].find((text) => textWidth(text, '400 13px') < room) || counts
}

/** Writes the week as it stands at a share of the track into the card, in place. */
function drawing(track, root, latest) {
  const { plan, places, now } = latest.current
  const { stops } = plan
  const find = (name) => root.querySelector(`[data-ahead="${name}"]`)
  const [mine, theirs, myLeft, theirLeft, verdict, chance, caption, clock] = ['me', 'them', 'me-left', 'them-left', 'verdict', 'chance', 'caption', 'clock'].map(find)
  const write = (node, text) => node && node.textContent !== text && (node.textContent = text)
  const knob = track.querySelector('.track-knob')
  const fill = track.querySelector('.track-fill')
  const stopNodes = [...track.querySelectorAll('.track-stop')]
  const timeNodes = [...track.querySelectorAll('.track-time')]
  const faces = [...track.querySelectorAll('.track-face[data-id]')].map((node) => {
    const { id, side } = node.dataset
    const index = plan.at(plan.asOf)[side].rows.findIndex((row) => String(row.player.playerId) === id)
    return { node, side, index, done: null }
  })
  const room = caption.parentElement.clientWidth * (caption.parentElement.clientHeight > 20 ? 1.8 : 1)
  const near = stops.map((stop) => playing(stop, room))

  const draw = (share) => {
    const shown = clamp(share, 0, 1)
    const away = shown > 0.004
    const { index, time } = timeAt(stops, places, shown)
    const then = plan.at(away ? time : plan.asOf)
    knob.style.transform = `translateX(${share * latest.current.width}px)`
    fill.style.transform = `scaleX(${shown})`
    for (const face of faces) {
      const done = (1 - then[face.side].rows[face.index].remaining).toFixed(3)
      if (done !== face.done) face.node.style.setProperty('--done', (face.done = done))
    }
    root.classList.toggle('is-away', away)
    stopNodes.forEach((node, at) => node.classList.toggle('is-on', away && at === index))
    timeNodes.forEach((node, at) => node.classList.toggle('is-on', away && at === index))
    track.setAttribute('aria-valuenow', Math.round(shown * 100))
    if (!away) {
      // Nothing of the forecast stays behind for anyone to find.
      for (const node of [mine, theirs, myLeft, theirLeft, verdict, chance, caption, clock]) write(node, '')
      track.setAttribute('aria-valuetext', 'Now, the real score')
      return
    }

    // The line under the scores counts with them as they read, or it would be 0.1 off now and then.
    const [my, their] = [formatPoints(then.me.score), formatPoints(then.them.score)]
    const lead = my - their
    const level = Math.abs(lead) < 0.05
    const when = new Date(Math.round(time / FIVE_MINUTES) * FIVE_MINUTES).toISOString()
    const moment = time > now ? `${weekday(when, 'short')} ${clockTime(when)}` : 'now'
    write(mine, my)
    write(theirs, their)
    mine.classList.toggle('is-behind', lead < -0.05)
    theirs.classList.toggle('is-behind', lead > 0.05)
    for (const [node, left] of [[myLeft, then.me.left], [theirLeft, then.them.left]]) write(node, `Forecast · ${left ? `${left} to play` : 'all played'}`)
    write(verdict, level ? 'Level' : `${lead > 0 ? 'Ahead' : 'Behind'} by ${formatPoints(Math.abs(lead))}`)
    verdict.className = level ? 'is-ahead' : lead > 0 ? 'is-ahead is-up' : 'is-ahead is-down'
    write(chance, chanceLabel(plan.chanceAt(then)))
    write(clock, `Forecast ${moment}`)
    write(caption, near[index])
    track.setAttribute(
      'aria-valuetext',
      `Forecast for ${moment}: ${mine.textContent} to ${theirs.textContent}, ${verdict.textContent.toLowerCase()}, ${chance.textContent} to win`
    )
  }
  return { draw }
}
