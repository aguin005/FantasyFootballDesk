import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import Icon from './Icon.jsx'
import Portrait from './Portrait.jsx'
import { InjuryPill, matchupText } from './ui.jsx'
import { takeFinger } from '../lib/drag.js'
import { formatPoints } from '../lib/format.js'
import { useHint } from '../lib/hints.js'
import { gameState } from '../lib/lineup.js'
import { defenseNote } from '../lib/opponent.js'
import { clamp } from '../lib/spring.js'

// How long a finger rests on a player before it is a hold.
const HOLD_MS = 280
// A slow tap is still a tap, and opens the player's sheet as always.
const TAP_MS = 420
// Moved this far before that, it scrolls.
const SCROLL_PX = 8
// Where the phone's own swipe back begins.
const SCREEN_EDGE = 20
// The heights of one player's lines at the top and at the bottom of the panel.
const HEAD = 76
const FOOT = 44
const HINT_MS = 5000
const LEAVE_MS = 250

/**
 * Hold a player in the list and their season opens above the finger. Slide on along
 * the list and it turns into the next player, and the next, until the finger lifts.
 *
 * children are the rows, each in an element with data-player, and players the same
 * ones in the same order. A tap still does what the row does.
 */
export default function Peek({ players, now, known, blocked, children }) {
  const [id, setId] = useState(null)
  const [ready, setReady] = useState(false)
  const list = useRef(null)
  const panel = useRef(null)
  const again = useRef(null)
  const { moving, done } = useHint(() => ['hold'], () => list.current.querySelector('[data-player]'), blocked)

  useEffect(() => {
    const node = list.current
    let hold = null
    let spent = false
    let frame = 0
    let last = 0
    let rows = []
    let current = null
    let place = 'top'

    const measure = () => {
      rows = [...node.querySelectorAll('[data-player]')].map((row) => {
        const box = row.getBoundingClientRect()
        return { row, id: row.dataset.player, from: box.top + window.scrollY, to: box.bottom + window.scrollY }
      })
    }
    const height = () => panel.current.offsetHeight + panel.current.offsetTop
    const shift = () => window.innerHeight - panel.current.offsetHeight - panel.current.offsetTop * 2
    const put = (where) => {
      place = where
      panel.current.style.setProperty('--shift', where === 'top' ? '0px' : `${shift()}px`)
    }
    const grow = (row, out) => {
      // It comes out of the player's picture, and goes back into it.
      const box = panel.current
      const from = row.querySelector('.avatar').getBoundingClientRect()
      const top = box.offsetTop + (place === 'top' ? 0 : shift())
      box.style.transformOrigin = `${from.left + from.width / 2 - box.offsetLeft}px ${from.top + from.height / 2 - top}px`
      box.classList.toggle('is-out', out)
    }
    const show = (y) => {
      const at = y + window.scrollY
      let near = null
      let least = Infinity
      for (const entry of rows) {
        const far = at < entry.from ? entry.from - at : at > entry.to ? at - entry.to : 0
        if (far < least) [near, least] = [entry, far]
      }
      if (!near || near.row === current?.row) return
      current?.row.classList.remove('is-peeked')
      current = near
      current.row.classList.add('is-peeked')
      setId(near.id)
    }
    const tick = (time) => {
      const passed = Math.min(50, last ? time - last : 16) / 16
      last = time
      const { y } = hold
      // The panel makes way for the finger.
      if (place === 'top' && y < height() + 6 && rows[0].from - window.scrollY < y) put('bottom')
      else if (place === 'bottom' && y > window.innerHeight - height() - 24) put('top')
      // Near an edge of the screen the list moves along.
      const low = window.innerHeight - 118 - y
      const high = y - (place === 'top' ? height() + 34 : 60)
      const by = low < 0 ? Math.min(9, 1 - low * 0.09) : high < 0 ? Math.max(-9, high * 0.09 - 1) : 0
      const more = by > 0 ? rows.at(-1).to - window.scrollY > window.innerHeight - 130 : window.scrollY > 0
      if (by && more) window.scrollBy(0, by * passed)
      show(y)
      frame = requestAnimationFrame(tick)
    }
    const open = () => {
      if (!panel.current) flushSync(() => setReady(true))
      measure()
      if (!rows.length) return
      hold.open = true
      takeFinger()
      const box = panel.current
      // The right player is in there from the first frame, and only what comes next rolls.
      box.classList.add('is-still')
      put(hold.y < height() + 6 ? 'bottom' : 'top')
      flushSync(() => show(hold.y))
      grow(current.row, true)
      box.getBoundingClientRect()
      box.classList.remove('is-still')
      grow(current.row, false)
      node.classList.add('is-peeking')
      last = 0
      frame = requestAnimationFrame(tick)
      done('hold')
    }
    const close = () => {
      if (!hold) return
      clearTimeout(hold.timer)
      cancelAnimationFrame(frame)
      if (hold.open) {
        if (panel.current) grow(current.row, true)
        node.classList.remove('is-peeking')
        current.row.classList.remove('is-peeked')
        current = null
      }
      hold = null
    }
    // New data in the middle of it: the rows may be other ones, and somewhere else.
    again.current = () => {
      if (!hold?.open) return
      measure()
      if (!rows.length) return close()
      current.row.classList.remove('is-peeked')
      current = null
      return show(hold.y)
    }

    const down = (event) => {
      spent = false
      if (hold) {
        // A second finger is no hold, and its first finger is no tap.
        spent = hold.open
        close()
        return
      }
      if (event.button > 0 || !node.contains(event.target) || !event.target.closest('[data-player]')) return
      if (event.pointerType === 'touch' && (event.clientX < SCREEN_EDGE || event.clientX > window.innerWidth - SCREEN_EDGE)) return
      hold = { id: event.pointerId, x: event.clientX, from: event.clientY, y: event.clientY, since: event.timeStamp, open: false, slid: false }
      hold.timer = setTimeout(open, HOLD_MS)
      // Drawn while the finger rests, so that it only has to open.
      setReady(true)
    }
    const move = (event) => {
      if (event.pointerId !== hold?.id) return
      hold.y = event.clientY
      if (Math.hypot(event.clientX - hold.x, event.clientY - hold.from) <= SCROLL_PX) return
      hold.slid = true
      if (!hold.open) close()
    }
    const up = (event) => {
      if (event.pointerId !== hold?.id) return
      spent = hold.open && (hold.slid || event.timeStamp - hold.since > TAP_MS)
      close()
    }
    // Letting go of a hold is no tap on whoever is there.
    const click = (event) => {
      if (!spent || event.detail === 0) return
      spent = false
      event.stopPropagation()
      event.preventDefault()
    }
    // While it is open the finger picks players, and does not scroll the page.
    const keep = (event) => hold?.open && event.cancelable && event.preventDefault()
    // Nor does the phone's own menu for a long press come up.
    const menu = (event) => hold && event.preventDefault()
    const hidden = () => document.hidden && close()

    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('resize', close)
    document.addEventListener('visibilitychange', hidden)
    node.addEventListener('touchmove', keep, { passive: false })
    node.addEventListener('contextmenu', menu)
    node.addEventListener('click', click, true)
    return () => {
      close()
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('resize', close)
      document.removeEventListener('visibilitychange', hidden)
      node.removeEventListener('touchmove', keep)
      node.removeEventListener('contextmenu', menu)
      node.removeEventListener('click', click, true)
    }
  }, [done])

  useLayoutEffect(() => again.current?.(), [players])

  return (
    <>
      <div className={moving ? 'peek-list is-nudging' : 'peek-list'} ref={list}>
        {children}
      </div>
      {ready && createPortal(<Panel ref={panel} players={players} id={id} now={now} known={known} />, document.body)}
      <Words shown={Boolean(moving)} />
    </>
  )
}

/** One line that says what there is to find, in the look of a toast. It leaves by itself. */
function Words({ shown }) {
  const [state, setState] = useState(null)
  useEffect(() => setState((was) => (shown ? 'in' : was && 'out')), [shown])
  useEffect(() => {
    if (!state) return undefined
    const timer = setTimeout(() => setState(state === 'in' ? 'out' : null), state === 'in' ? HINT_MS : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [state])
  if (!state) return null
  return createPortal(
    <div className={state === 'in' ? 'toast glass is-hint' : 'toast glass is-hint is-leaving'} data-icon="chart">
      <Icon name="chart" strokeWidth={2.2} />
      Hold a player for their season
    </div>,
    document.body
  )
}

const Panel = memo(function Panel({ ref, players, id, now, known }) {
  const index = Math.max(0, players.findIndex((player) => String(player.playerId) === id))
  // Everyone on one scale and the same weeks, so the bars of two players compare.
  const { top, count } = useMemo(() => {
    const games = players.flatMap((player) => player.gameLog?.weeks || [])
    return { top: Math.max(20, ...games.map(([, , points]) => points)), count: Math.max(0, ...games.map(([week]) => week)) }
  }, [players])
  const heads = useMemo(() => players.map((player) => <Head key={player.playerId} player={player} now={now} known={known} />), [players, now, known])
  const feet = useMemo(() => players.map((player) => <Foot key={player.playerId} player={player} />), [players])

  const games = new Map((players[index].gameLog?.weeks || []).map(([week, , points]) => [week, points]))
  const weeks = Array.from({ length: count }, (_, at) => at + 1)
  // Numbers of 12 pixels need this much room, or only every second week has one.
  const sparse = count > 12
  return (
    <div className="peek glass glass-strong is-out" ref={ref} aria-hidden="true">
      <div className="peek-reel" style={{ height: HEAD }}>
        <div style={{ transform: `translateY(${-index * HEAD}px)` }}>{heads}</div>
      </div>
      {count > 0 && (
        <div className={sparse ? 'peek-season is-long' : 'peek-season'} style={{ '--weeks': count }}>
          <div className="peek-plot">
            <span
              className="peek-average"
              style={{ transform: `translateY(${-clamp(average(players[index]) / top, 0, 1) * 100}%)`, opacity: games.size ? 1 : 0 }}
            />
            {weeks.map((week, at) => (
              <span key={week} className="peek-col">
                {/* A game without points still shows as one, and a week without a game stays empty. */}
                <span
                  className="peek-bar"
                  style={{
                    transform: `translateY(${games.has(week) ? 100 - clamp(games.get(week) / top, 0.02, 1) * 100 : 100}%)`,
                    transitionDelay: `${at * 9}ms`
                  }}
                />
              </span>
            ))}
          </div>
          <div className="peek-weeks">
            {weeks.map((week) => (
              <span key={week}>{sparse && week % 2 === 0 ? '' : week}</span>
            ))}
          </div>
        </div>
      )}
      <div className="peek-reel" style={{ height: FOOT }}>
        <div style={{ transform: `translateY(${-index * FOOT}px)` }}>{feet}</div>
      </div>
    </div>
  )
})

const average = ({ gameLog }) => {
  const weeks = gameLog?.weeks || []
  return weeks.length ? weeks.reduce((sum, [, , points]) => sum + points, 0) / weeks.length : 0
}

/** Who it is, and the same number their row ends with. */
function Head({ player, now, known }) {
  const state = gameState(player, now)
  const scored = player.points != null && (state === 'live' || state === 'played')
  const value = scored ? player.points : player.projected
  return (
    <div className="peek-head" style={{ height: HEAD }}>
      <Portrait player={player} />
      <span className="peek-who">
        <span className="peek-name">
          <span>{player.name}</span>
          <InjuryPill status={player.injuryStatus} />
        </span>
        <span className="peek-sub">{[player.team, matchupText(player, now, known)].filter(Boolean).join(' · ')}</span>
      </span>
      {value != null && (
        <span className="row-trail">
          <span className="peek-points">{formatPoints(value)}</span>
          <span className="row-caption">{scored ? (state === 'live' ? 'live' : 'pts') : 'proj'}</span>
        </span>
      )}
    </div>
  )
}

const UNLOGGED = { DEF: 'No weekly points for defenses', K: 'No weekly points for kickers' }

function Foot({ player }) {
  const weeks = player.gameLog?.weeks || []
  const best = weeks.reduce((top, game) => (!top || game[2] > top[2] ? game : top), null)
  const note =
    player.injuryNote || defenseNote(player) || (player.seasonProjected != null && `Season projection ${formatPoints(player.seasonProjected, 0)}`)
  return (
    <div className="peek-foot" style={{ height: FOOT }}>
      <span>
        {weeks.length > 1 ? (
          <>
            <strong>{formatPoints(average(player))}</strong> on average, best <strong>{formatPoints(best[2])}</strong> in week {best[0]}
          </>
        ) : best ? (
          <>
            <strong>{formatPoints(best[2])}</strong> in week {best[0]}, the only game so far
          </>
        ) : (
          UNLOGGED[player.position] || 'No games yet this season'
        )}
      </span>
      {note && <span>{note}</span>}
    </div>
  )
}
