import { useCallback, useEffect, useRef, useState } from 'react'
import Contours, { Globe } from './Contours.jsx'
import Portrait from './Portrait.jsx'
import Icon from './Icon.jsx'
import { plural } from '../lib/format.js'
import { ordinal } from '../lib/opponent.js'
import { summaryLines } from '../lib/wrapped.js'
import { shareStory } from '../lib/shareCard.js'

/**
 * Your season, wrapped: full screen story slides, one fact at a time, over
 * rippling contours drawn from your weekly scores.
 *
 * Tap the right side for the next slide and the left for the one before, swipe
 * sideways to do the same, hold to pause, and swipe down to close. The arrow
 * keys, the space bar and Escape work too, and the pause button holds a slide
 * for as long as you need. The last slide waits for you.
 */

// Ring colors for each slide, center out. Neon on near black, a different pair
// for every slide so each one reads as its own place.
const PALETTES = {
  intro: ['#d7ff3f', '#2fe6ff', '#8b5cff'],
  opener: ['#ffe24a', '#ff7a2f', '#ff4fd8'],
  points: ['#2fe6ff', '#3d7bff', '#8b5cff'],
  players: ['#ff4fd8', '#8b5cff', '#3d7bff'],
  games: ['#d7ff3f', '#3dffa8', '#2fe6ff'],
  cards: ['#ffe24a', '#ff7a2f', '#ff4560'],
  windows: ['#3d7bff', '#2fe6ff', '#d7ff3f'],
  home: ['#3dffa8', '#2fe6ff', '#3d7bff'],
  bench: ['#ff4560', '#ff7a2f', '#ffe24a'],
  twin: ['#ff4fd8', '#2fe6ff', '#8b5cff'],
  movie: ['#ffe24a', '#ff4560', '#8b5cff'],
  summary: ['#d7ff3f', '#ff4fd8', '#3d7bff']
}

const SLIDE_MS = 7000

/** The slides this season has the numbers for, in the order they play. */
export function slidesFor(story) {
  if (!story) return []
  return [
    { key: 'intro', Slide: Intro },
    story.opener && { key: 'opener', Slide: Opener },
    { key: 'points', Slide: Points },
    story.topPlayers.length > 0 && { key: 'players', Slide: TopPlayers },
    story.topGames.length > 0 && { key: 'games', Slide: TopGames },
    story.cards.length > 0 && { key: 'cards', Slide: Cards, ms: 14000 },
    story.windows.length > 0 && { key: 'windows', Slide: Windows },
    story.homeField && { key: 'home', Slide: HomeField },
    story.bench && { key: 'bench', Slide: Bench },
    story.twin && { key: 'twin', Slide: Twin },
    { key: 'movie', Slide: Movie, ms: 9000 },
    { key: 'summary', Slide: Summary, ms: 0 }
  ].filter(Boolean)
}

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** A number that counts up from zero when its slide opens. */
function useCountUp(target, duration = 1500) {
  const [value, setValue] = useState(() => (reducedMotion() ? target : 0))
  useEffect(() => {
    if (reducedMotion()) {
      setValue(target)
      return undefined
    }
    let frame = 0
    const start = performance.now()
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration)
      setValue(target * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])
  return value
}

export default function Wrapped({ open, story, onClose }) {
  const slides = slidesFor(story)
  const [index, setIndex] = useState(0)
  const [held, setHeld] = useState(false)
  const [paused, setPaused] = useState(false)
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  const press = useRef(null)
  const holdTimer = useRef(0)
  const dialog = useRef(null)
  const opener = useRef(null)

  // Mounted through the closing fade, and back to the first slide on each opening.
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement
      setMounted(true)
      setIndex(0)
      setPaused(false)
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const timer = setTimeout(() => setMounted(false), 320)
    opener.current?.focus?.()
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (open && mounted) dialog.current?.focus()
  }, [open, mounted])

  const last = slides.length - 1
  const next = useCallback(() => setIndex((current) => Math.min(last, current + 1)), [last])
  const previous = useCallback(() => setIndex((current) => Math.max(0, current - 1)), [])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight') next()
      else if (event.key === 'ArrowLeft') previous()
      else if (event.key === ' ' && !event.target.closest?.('button, a')) {
        event.preventDefault()
        setPaused((value) => !value)
      } else return
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, next, previous, onClose])

  if (!mounted || !story) return null
  const current = slides[Math.min(index, last)]
  const { Slide } = current
  const ms = current.ms ?? SLIDE_MS
  const stopped = paused || held

  const down = (event) => {
    if (event.target.closest('[data-interactive]')) return
    press.current = { x: event.clientX, y: event.clientY }
    clearTimeout(holdTimer.current)
    holdTimer.current = setTimeout(() => setHeld(true), 220)
  }
  const up = (event) => {
    clearTimeout(holdTimer.current)
    const start = press.current
    press.current = null
    const wasHeld = held
    setHeld(false)
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (dy > 90 && Math.abs(dx) < 80) return onClose()
    if (wasHeld) return
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? next() : previous()
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientX - box.left < box.width * 0.3 ? previous() : next()
  }
  const cancel = () => {
    clearTimeout(holdTimer.current)
    press.current = null
    setHeld(false)
  }

  return (
    <div
      ref={dialog}
      className={shown ? 'wrapped is-open' : 'wrapped'}
      role="dialog"
      aria-modal="true"
      aria-label={`Your ${story.season} season, wrapped`}
      tabIndex={-1}
      data-slide={current.key}
    >
      <div className="wrapped-bar">
        <div className="wrapped-progress" aria-hidden="true">
          {slides.map((slide, position) => (
            <span key={slide.key} className={position < index ? 'is-done' : position === index ? 'is-current' : undefined}>
              {position === index && (
                <i
                  key={`${slide.key}-${index}`}
                  className={ms ? 'is-timed' : 'is-full'}
                  style={{ animationDuration: `${ms}ms`, animationPlayState: stopped ? 'paused' : 'running' }}
                  onAnimationEnd={next}
                />
              )}
            </span>
          ))}
        </div>
        <div className="wrapped-controls">
          <span className="wrapped-league">{story.league.name}</span>
          <button
            type="button"
            className="icon-btn wrapped-button press"
            aria-label={paused ? 'Play' : 'Pause'}
            aria-pressed={paused}
            onClick={() => setPaused(!paused)}
          >
            <Icon name={paused ? 'play' : 'pauseBars'} strokeWidth={2.4} />
          </button>
          <button type="button" className="icon-btn wrapped-button press" aria-label="Close" onClick={onClose}>
            <Icon name="close" strokeWidth={2.4} />
          </button>
        </div>
      </div>

      <p className="visually-hidden" aria-live="polite">
        Slide {index + 1} of {slides.length}
      </p>

      <div
        className="wrapped-stage"
        onPointerDown={down}
        onPointerUp={up}
        onPointerCancel={cancel}
        onPointerLeave={cancel}
      >
        <section key={current.key} className="wrap-slide" data-slide={current.key}>
          <Contours
            className="wrap-contours"
            values={story.weekly.map((week) => week.points)}
            seed={`${story.league.name}-${current.key}`}
            colors={PALETTES[current.key]}
            rings={current.key === 'intro' ? 22 : 16}
            y={current.key === 'intro' ? 0.42 : 0.5}
          />
          <div className="wrap-grain" aria-hidden="true" />
          <div className="wrap-content">
            <Slide story={story} onReplay={() => setIndex(0)} />
          </div>
        </section>
      </div>
    </div>
  )
}

function Kicker({ children }) {
  return <p className="wrap-kicker">{children}</p>
}

function Intro({ story }) {
  return (
    <div className="wrap-intro">
      <Kicker>{story.league.teamName}</Kicker>
      <h2 className="wrap-hero">
        <span className="wrap-year">{story.season}</span>
        <span className="wrap-word">Wrapped</span>
      </h2>
      <p className="wrap-body">
        Your season, mapped. {plural(story.weeks, 'week')} of {story.league.name}, one landscape.
      </p>
    </div>
  )
}

// How each kickoff window reads in a sentence.
const WINDOW_PHRASE = {
  thursday: 'on a Thursday',
  morning: 'on a Sunday morning abroad',
  early: 'in the Sunday early games',
  late: 'in the Sunday late games',
  night: 'on Sunday night',
  monday: 'on Monday night',
  other: ''
}

function Opener({ story }) {
  const { opener } = story
  return (
    <div className="wrap-stack">
      <Kicker>Your opening drive</Kicker>
      <div className="wrap-spotlight">
        <span className="wrap-glow">
          <Portrait player={opener} size="hero" />
        </span>
      </div>
      <h2 className="wrap-title">{opener.name}</h2>
      <p className="wrap-body">
        The first points of your season: <strong>{opener.points.toFixed(1)}</strong> in week {opener.week}{' '}
        {WINDOW_PHRASE[opener.window] || ''}
        {opener.opponent ? ` against ${opener.opponent}` : ''}.
      </p>
    </div>
  )
}

function Points({ story }) {
  const { points, weekly } = story
  const value = useCountUp(points.total)
  const top = Math.max(...weekly.map((week) => week.points), 1)
  const rank =
    points.rank === 1
      ? 'more than anyone in your league'
      : points.outscored
        ? `more than ${points.outscored} of the ${points.teams - 1} other managers`
        : null
  return (
    <div className="wrap-stack">
      <Kicker>This season you scored</Kicker>
      <p className="wrap-big">{value.toFixed(1)}</p>
      <p className="wrap-unit">points</p>
      <p className="wrap-body">
        That is {points.average.toFixed(1)} a week{rank ? `, ${rank}` : ''}. Your best was{' '}
        <strong>{points.best.points.toFixed(1)}</strong> in week {points.best.week}.
      </p>
      <div className="wrap-rhythm" role="img" aria-label={`Your score each week, from ${weekly[0].points} in week ${weekly[0].week}`}>
        {weekly.map((week, position) => (
          <span
            key={week.week}
            className={week.week === points.best.week ? 'is-best' : undefined}
            style={{ '--h': `${Math.max(8, (week.points / top) * 100)}%`, '--i': position }}
          />
        ))}
      </div>
    </div>
  )
}

function TopPlayers({ story }) {
  const [first, ...rest] = story.topPlayers
  return (
    <div className="wrap-stack">
      <Kicker>Your top players</Kicker>
      <div className="wrap-leader">
        <span className="wrap-glow">
          <Portrait player={first} size="hero" />
        </span>
        <div>
          <span className="wrap-rank">#1</span>
          <h2 className="wrap-title">{first.name}</h2>
          <p className="wrap-body">
            {first.points.toFixed(1)} points for you in {plural(first.starts, 'start')}.
          </p>
        </div>
      </div>
      <ol className="wrap-list" start={2}>
        {rest.map((player, index) => (
          <li key={player.playerId}>
            <span className="wrap-rank">{index + 2}</span>
            <Portrait player={player} />
            <span className="wrap-name">{player.name}</span>
            <span className="wrap-value">{player.points.toFixed(1)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function TopGames({ story }) {
  return (
    <div className="wrap-stack">
      <Kicker>Your top games</Kicker>
      <h2 className="wrap-title">The weeks they went off</h2>
      <ol className="wrap-list is-games">
        {story.topGames.map((game, index) => (
          <li key={`${game.playerId}-${game.week}`}>
            <span className="wrap-rank">{index + 1}</span>
            <Portrait player={game} />
            <span className="wrap-name">
              {game.name}
              <small>
                Week {game.week}
                {game.opponent ? ` vs ${game.opponent}` : ''}
              </small>
            </span>
            <span className="wrap-value">{game.points.toFixed(1)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Cards({ story }) {
  return (
    <div className="wrap-stack is-wide">
      <Kicker>Your trading cards</Kicker>
      <h2 className="wrap-title">The set you built</h2>
      <div className="card-rail" data-interactive>
        {story.cards.map((card) => (
          <TradingCard key={card.playerId} card={card} count={story.cards.length} season={story.season} />
        ))}
      </div>
      <p className="wrap-hint">Swipe through, tap a card to flip it.</p>
    </div>
  )
}

const FINISH = { gold: 'Gold foil', holo: 'Holo', chrome: 'Chrome' }

function TradingCard({ card, count, season }) {
  const [flipped, setFlipped] = useState(false)
  const face = useRef(null)
  const tilt = (event) => {
    const box = face.current?.getBoundingClientRect()
    if (!box) return
    face.current.style.setProperty('--mx', ((event.clientX - box.left) / box.width).toFixed(3))
    face.current.style.setProperty('--my', ((event.clientY - box.top) / box.height).toFixed(3))
  }
  return (
    <button
      ref={face}
      type="button"
      className={['trading-card', `is-${card.finish}`, flipped && 'is-flipped'].filter(Boolean).join(' ')}
      aria-pressed={flipped}
      aria-label={`${card.name}, ${FINISH[card.finish]} card ${card.number} of ${count}. ${flipped ? 'Showing stats.' : 'Tap for stats.'}`}
      onClick={() => setFlipped(!flipped)}
      onPointerMove={tilt}
      data-pos={card.position || undefined}
    >
      <span className="trading-card-inner">
        <span className="trading-card-face is-front">
          <span className="trading-card-top">
            <span>
              {String(card.number).padStart(2, '0')}/{String(count).padStart(2, '0')}
            </span>
            <span>{FINISH[card.finish]}</span>
          </span>
          <span className="trading-card-art">
            <Contours values={[card.points, card.average, card.best.points]} seed={card.playerId} colors={['#ffffff', '#ffffff']} rings={9} animate={false} width={1} />
            <Portrait player={card} size="card" />
          </span>
          <span className="trading-card-name">{card.name}</span>
          <span className="trading-card-meta">
            <span className="trading-card-pos">{card.position}</span>
            {card.team}
          </span>
          <span className="trading-card-points">
            {card.points.toFixed(1)} <small>pts for you</small>
          </span>
          <span className="trading-card-foil" aria-hidden="true" />
        </span>
        <span className="trading-card-face is-back">
          <span className="trading-card-top">
            <span>{card.name}</span>
            <span>{season}</span>
          </span>
          <span className="trading-card-stats">
            <span>
              <b>{card.starts}</b> starts
            </span>
            <span>
              <b>{card.average.toFixed(1)}</b> a start
            </span>
            <span>
              <b>{card.best.points.toFixed(1)}</b> best, wk {card.best.week}
            </span>
            <span>
              <b>{card.booms}</b> games of 20+
            </span>
            <span>
              <b>{card.steady}</b> of 10+
            </span>
            <span>
              <b>{Math.round(card.share * 100)}%</b> of your points
            </span>
          </span>
        </span>
      </span>
    </button>
  )
}

function Windows({ story }) {
  const [top] = story.windows
  return (
    <div className="wrap-stack">
      <Kicker>When you scored</Kicker>
      <h2 className="wrap-title">{top.label} was your time</h2>
      <p className="wrap-body">
        {Math.round(top.share * 100)}% of your points came {WINDOW_PHRASE[top.key] || 'then'}.
      </p>
      <ul className="wrap-bars">
        {story.windows.map((window) => (
          <li key={window.key} style={{ '--w': `${Math.max(4, window.share * 100)}%` }}>
            <span className="wrap-bar-label">{window.label}</span>
            <span className="wrap-bar">
              <i />
            </span>
            <span className="wrap-bar-value">{Math.round(window.share * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function HomeField({ story }) {
  const home = story.homeField
  return (
    <div className="wrap-stack">
      <Kicker>Your home field</Kicker>
      <Globe lat={home.lat} lon={home.lon} className="wrap-globe" />
      <h2 className="wrap-title">{home.stadium}</h2>
      <p className="wrap-body">
        {home.city ? `${home.city}. ` : ''}
        <strong>{home.points.toFixed(1)}</strong> points from {plural(home.games, 'start')} here,{' '}
        {Math.round(home.share * 100)}% of your season across {home.stadiums} stadiums.
        {home.players.length ? ` Led by ${listNames(home.players)}.` : ''}
      </p>
    </div>
  )
}

function Bench({ story }) {
  const { bench } = story
  return (
    <div className="wrap-stack">
      <Kicker>The one that got away</Kicker>
      <div className="wrap-spotlight is-dim">
        <span className="wrap-glow">
          <Portrait player={bench.best} size="hero" />
        </span>
      </div>
      <h2 className="wrap-title">{bench.best.name}</h2>
      <p className="wrap-body">
        <strong>{bench.best.points.toFixed(1)}</strong> points on your bench in week {bench.best.week}. In all,{' '}
        {bench.total.toFixed(1)} points sat on your bench this season.
      </p>
    </div>
  )
}

function Twin({ story }) {
  const { twin } = story
  const match = Math.round(twin.match * 100)
  return (
    <div className="wrap-stack">
      <Kicker>Your fantasy twin</Kicker>
      <div className="wrap-venn" role="img" aria-label={`${match}% match`}>
        <span className="is-you">You</span>
        <span className="is-them">{initials(twin.name)}</span>
        <b>{match}%</b>
      </div>
      <h2 className="wrap-title">{twin.name}</h2>
      <p className="wrap-body">
        In step {twin.inStep} of {twin.weeks} weeks, up together and down together. You averaged{' '}
        {twin.yourAverage.toFixed(1)}, they averaged {twin.theirAverage.toFixed(1)}.
        {twin.meetings ? ` Head to head, you won ${twin.won} of ${twin.meetings}.` : ''}
      </p>
    </div>
  )
}

function Movie({ story }) {
  const { movie } = story
  return (
    <div className="wrap-stack">
      <Kicker>Your season, the movie</Kicker>
      <div className="poster" data-movie={movie.key}>
        <span className="poster-top">Now showing</span>
        <h2 className="poster-title">{movie.title}</h2>
        <p className="poster-tagline">{movie.tagline}</p>
        <p className="poster-credits">
          Starring <b>{movie.starring}</b>
          {movie.with.length ? (
            <>
              {' '}
              with <b>{listNames(movie.with)}</b>
            </>
          ) : null}
        </p>
        <p className="poster-reason">{movie.reason}</p>
        <span className="poster-foot">
          {story.league.teamName} · {movie.record} · {story.season}
        </span>
      </div>
    </div>
  )
}

function Summary({ story, onReplay }) {
  const [status, setStatus] = useState(null)
  const share = async () => {
    setStatus('working')
    try {
      const result = await shareStory(story)
      setStatus(result === 'saved' ? 'saved' : result === 'shared' ? 'shared' : null)
    } catch {
      setStatus('failed')
    }
  }
  return (
    <div className="wrap-stack">
      <div className="share-card">
        <span className="share-card-year">
          {story.season} <em>Wrapped</em>
        </span>
        <span className="share-card-team">{story.league.teamName}</span>
        <span className="share-card-league">
          {story.league.name} · {story.movie.record}
          {story.points.rank ? ` · ${ordinal(story.points.rank)} in points` : ''}
        </span>
        <dl>
          {summaryLines(story).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="wrap-actions" data-interactive>
        <button type="button" className="wrap-share press" onClick={share} disabled={status === 'working'}>
          <Icon name="share" strokeWidth={2.4} />
          {status === 'working' ? 'Making your card' : 'Share'}
        </button>
        <button type="button" className="wrap-replay press" onClick={onReplay}>
          Watch again
        </button>
      </div>
      <p className="wrap-hint" role="status">
        {status === 'saved' ? 'Saved to your downloads.' : status === 'shared' ? 'Shared.' : status === 'failed' ? 'The card could not be made. Try again.' : ''}
      </p>
    </div>
  )
}

function listNames(names) {
  if (names.length <= 1) return names[0] || ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function initials(name = '') {
  return String(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
}

/**
 * The way in, on Today: a card with the rings already moving and the year in
 * big type.
 */
export function WrappedCard({ story, onOpen }) {
  if (!story) return null
  return (
    <section className="section" aria-label="Wrapped">
      <button type="button" className="wrapped-card press" onClick={onOpen}>
        <Contours
          className="wrapped-card-rings"
          values={story.weekly.map((week) => week.points)}
          seed={story.league.name}
          colors={PALETTES.intro}
          rings={14}
          x={0.78}
          y={0.5}
        />
        <span className="wrap-grain" aria-hidden="true" />
        <span className="wrapped-card-text">
          <span className="wrapped-card-year">{story.season}</span>
          <span className="wrapped-card-word">Wrapped</span>
          <span className="wrapped-card-sub">
            Your season, unwrapped. {plural(story.weeks, 'week')} in.
          </span>
        </span>
        <Icon name="chevronRight" className="wrapped-card-chev" strokeWidth={2.6} />
      </button>
    </section>
  )
}
