import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import GameTrack from './GameTrack.jsx'
import Icon from './Icon.jsx'
import Summary from './Summary.jsx'
import { ForecastPill, MatchupFace, MatchupState, leadOf } from './Matchup.jsx'
import { deckMotion } from '../lib/deckMotion.js'
import { takeFinger, tracker } from '../lib/drag.js'
import { forecast } from '../lib/forecast.js'
import { formatPoints } from '../lib/format.js'
import { useHint } from '../lib/hints.js'

// With this many leagues every card behind shows its name and score. With more the
// league buttons stay, and only slivers of the next few show that there is a deck.
const MOST_EDGES = 4
const EDGE = 40
const SLIVERS = 3
const SLIVER = 9
const DRAG_PX = 6
// Where the phone's own swipe back begins.
const SCREEN_EDGE = 20

// Which league lies where, for coming back to Today.
let kept = []

/** Whether this many leagues are all to be seen on the deck, so no buttons are needed beside it. */
export const showsAll = (count) => count > 1 && count <= MOST_EDGES

/**
 * Every league's week in one deck, the one you are looking at in front. Flick it
 * aside and it goes to the back, or tap the edge of another to pull that one out.
 * Who touches what: a finger that lands on the time track slides the time, one that
 * moves sideways anywhere else on the front card takes the card, and up and down
 * always scrolls the page.
 */
export default function Deck({ leagues, activeId, reportsOf, now, unseen, blocked, onChange, onOpen }) {
  const ids = leagues.map((league) => league.id)
  const key = ids.join('\n')
  const count = ids.length
  const shape = useMemo(
    () => (showsAll(count) ? { edges: count - 1, strip: EDGE } : { edges: Math.min(SLIVERS, count - 1), strip: SLIVER }),
    [count]
  )
  const root = useRef(null)
  const nodes = useRef(new Map())
  const told = useRef(activeId)
  const [front, setFront] = useState(activeId)

  const latest = useRef({})
  latest.current = { onChange }
  const motion = useRef(null)
  motion.current ??= deckMotion({
    nodes: nodes.current,
    root: () => root.current,
    onTurn: (id) => {
      told.current = id
      latest.current.onChange(id)
    }
  })

  const { hint, moving: nudge, done } = useHint(
    () => [forecast(reportsOf(leagues.find((league) => league.id === activeId)).matchup) && 'slide', count > 1 && 'flick'].filter(Boolean),
    (name) => nodes.current.get(front)?.querySelector(name === 'slide' ? '.track' : '.deck-face'),
    blocked
  )

  // The leagues as they are now: new ones at the back, gone ones out, the chosen one in front.
  useLayoutEffect(() => {
    const deck = motion.current
    const was = (deck.order.length ? deck.order : kept).filter((id) => ids.includes(id))
    const all = [...was, ...ids.filter((id) => !was.includes(id))]
    const chosen = deck.order.length && ids.includes(deck.order[0]) ? deck.order[0] : activeId
    deck.place([chosen, ...all.filter((id) => id !== chosen)], shape)
    setFront(chosen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shape])

  useLayoutEffect(() => {
    const measure = () => motion.current.measure(new Map([...nodes.current].map(([id, node]) => [id, node.offsetHeight])))
    measure()
    const watcher = new ResizeObserver(measure)
    for (const node of nodes.current.values()) watcher.observe(node)
    return () => watcher.disconnect()
  }, [key, shape])

  // Gone to another tab in the middle of it all, the card in front is the league there.
  useLayoutEffect(() => {
    const deck = motion.current
    return () => {
      kept = deck.order
      deck.settle()
      deck.stop()
    }
  }, [])

  const pick = useCallback((id) => {
    motion.current.pick(id)
    setFront(id)
  }, [])

  // Chosen somewhere else, on the league buttons, the card comes out of the deck too.
  useEffect(() => {
    if (activeId === told.current) return
    told.current = activeId
    pick(activeId)
  }, [activeId, pick])

  useEffect(() => {
    if (count < 2) return undefined
    const node = root.current
    const deck = motion.current
    let drag = null
    let swallow = false

    const end = (stay) => {
      const { id, on, finger, time } = drag
      drag = null
      node.classList.remove('is-dragged')
      if (!on) return
      if (deck.release(id, finger.speed(time), { stay })) done('flick')
      setFront(deck.order[0])
    }
    const down = (event) => {
      swallow = false
      if (drag) {
        // A second finger is a pinch, and the card goes back.
        if (event.pointerId !== drag.pointer) end(true)
        return
      }
      if (event.button > 0 || !node.contains(event.target) || event.target.closest('.track')) return
      if (event.pointerType === 'touch' && (event.clientX < SCREEN_EDGE || event.clientX > window.innerWidth - SCREEN_EDGE)) return
      const id = ids.find((entry) => nodes.current.get(entry)?.contains(event.target))
      const aside = id === undefined ? null : deck.hold(id)
      if (aside === null) return
      drag = { id, pointer: event.pointerId, from: event.clientX - aside, x: event.clientX, y: event.clientY, on: false, finger: tracker(event.clientX, event.timeStamp), time: event.timeStamp }
      // One still moving stops under the finger.
      if (Math.abs(aside) > 2) start(event, 0)
    }
    const start = (event, slack) => {
      drag.on = true
      drag.from += slack
      node.classList.add('is-dragged')
      node.setPointerCapture?.(event.pointerId)
      takeFinger()
      deck.drag(drag.id, event.clientX - drag.from)
      setFront(drag.id)
    }
    const move = (event) => {
      if (event.pointerId !== drag?.pointer) return
      drag.time = event.timeStamp
      // A busy phone hands over several steps of a flick as one.
      const steps = event.getCoalescedEvents?.() ?? []
      for (const step of steps.length ? steps : [event]) drag.finger.move(step.clientX, step.timeStamp)
      if (drag.on) return deck.drag(drag.id, event.clientX - drag.from)
      const x = event.clientX - drag.x
      if (Math.abs(x) >= DRAG_PX && Math.abs(x) > Math.abs(event.clientY - drag.y)) start(event, Math.sign(x) * DRAG_PX)
      return undefined
    }
    const up = (event) => {
      if (event.pointerId !== drag?.pointer) return
      drag.time = event.timeStamp
      swallow = drag.on
      end(event.type === 'pointercancel')
    }
    // Letting go of a card is not a tap on it.
    const click = (event) => {
      if (!swallow || event.detail === 0) return
      swallow = false
      event.stopPropagation()
      event.preventDefault()
    }
    const turned = () => drag && end(true)
    // Safari would still start to scroll when a sideways finger turns up or down.
    const keep = (event) => drag?.on && event.cancelable && event.preventDefault()

    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('resize', turned)
    node.addEventListener('touchmove', keep, { passive: false })
    node.addEventListener('click', click, true)
    return () => {
      if (drag) end(true)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('resize', turned)
      node.removeEventListener('touchmove', keep)
      node.removeEventListener('click', click, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, count, done])

  const edges = showsAll(count)
  const choose = useCallback(
    (id, opens) => {
      if (motion.current.order[0] !== id) pick(id)
      else if (opens) {
        motion.current.settle()
        onOpen()
      }
    },
    [pick, onOpen]
  )
  const used = useCallback(() => done('slide'), [done])
  const wave = useCallback(() => hint && done(hint), [hint, done])

  return (
    <section
      className={count > 1 ? 'deck' : 'deck is-single'}
      ref={root}
      role={edges ? 'radiogroup' : undefined}
      aria-label={edges ? 'Leagues' : "This week's matchup"}
    >
      {leagues.map((league) => (
        <Card
          key={league.id}
          league={league}
          {...reportsOf(league)}
          now={now}
          front={league.id === front}
          edge={edges}
          count={league.id === front ? 0 : unseen?.get(league.id) || 0}
          hint={league.id === front ? hint : null}
          nudge={league.id === front ? nudge : null}
          nodes={nodes.current}
          onChoose={choose}
          onSlid={used}
          onWave={wave}
        />
      ))}
    </section>
  )
}

const HINTS = {
  slide: 'Slide the ring to play the week forward',
  flick: 'Flick the card aside for the next league'
}

const Card = memo(function Card({ league, report, matchup, prep, now, front, edge, count, hint, nudge, nodes, onChoose, onSlid, onWave }) {
  const face = useRef(null)
  const plan = useMemo(() => forecast(matchup, prep?.theirRows), [matchup, prep])
  const words = HINTS[hint === 'slide' && !plan ? null : hint]
  const keep = useCallback(
    (node) => {
      if (node) nodes.set(league.id, node)
      else nodes.delete(league.id)
    },
    [nodes, league.id]
  )
  return (
    <div className={front ? 'deck-card is-front' : 'deck-card'} data-platform={league.platform} ref={keep}>
      <div className={nudge === 'flick' ? 'card deck-face is-nudging' : 'card deck-face'} ref={face}>
        {edge && <Edge league={league} matchup={matchup} front={front} count={count} tracked={Boolean(plan)} onChoose={onChoose} />}
        <div className="deck-body" inert={!front}>
          {matchup ? (
            <MatchupFace
              matchup={matchup}
              league={league}
              prep={prep}
              nextKickoff={report.nextKickoff}
              heading={!edge}
              tracked={Boolean(plan)}
              onOpen={() => onChoose(league.id, true)}
            />
          ) : (
            <Summary league={league} report={report} now={now} />
          )}
          {plan && <GameTrack plan={plan} now={now} card={face} moving={nudge === 'slide'} onUsed={onSlid} />}
          {(plan || words) && (
            <p className="deck-foot">
              {words ? (
                <button type="button" className="deck-hint is-real" onClick={onWave}>
                  {words}
                  <Icon name="close" strokeWidth={2.4} />
                </button>
              ) : (
                plan && <span className="is-real">{restLine(matchup)}</span>
              )}
              {plan && <span className="is-ahead" data-ahead="caption" aria-hidden="true" />}
            </p>
          )}
        </div>
      </div>
      <span className="deck-shade" />
    </div>
  )
})

/** The line that stays in sight of every card behind the front one: which league, and how it stands. */
function Edge({ league, matchup, front, count, tracked, onChoose }) {
  const lead = leadOf(matchup)
  const standing = !lead
    ? 'no matchup this week'
    : `${matchup.final ? 'final, ' : lead.projected ? 'projected ' : ''}${Math.abs(lead.by) < 0.005 ? 'level' : `${lead.by > 0 ? 'ahead' : 'behind'} by ${formatPoints(Math.abs(lead.by))}`}`
  return (
    <button
      type="button"
      role="radio"
      aria-checked={front}
      aria-label={[league.name, league.record, standing, count > 0 && `${count} new ${count === 1 ? 'change' : 'changes'}`].filter(Boolean).join(', ')}
      className="deck-edge"
      onClick={() => onChoose(league.id, Boolean(matchup))}
    >
      <span className="platform-dot" />
      <span className="deck-name">{league.name}</span>
      <span className="deck-record">{league.record}</span>
      {count > 0 && <span className="count-badge">{count}</span>}
      <span className="deck-standing">
        {matchup && <MatchupState final={matchup.final} live={matchup.live} />}
        {lead && (
          <span className={Number(lead.text) > 0 ? 'deck-lead is-up' : Number(lead.text) < 0 ? 'deck-lead is-down' : 'deck-lead'}>
            {lead.projected && <small>proj</small>}
            {lead.text}
          </span>
        )}
      </span>
      {tracked && <ForecastPill />}
    </button>
  )
}

/** Who is left on both sides, which the track below the score shows by face. */
function restLine({ me, them }) {
  const parts = [me.left && `${me.left} of yours`, them.left && `${them.left} of theirs`].filter(Boolean)
  return `${parts.length < 2 ? 'Only ' : ''}${parts.join(' and ')} still to play`
}
