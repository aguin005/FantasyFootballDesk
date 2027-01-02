import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import NavBar from './components/NavBar.jsx'
import TabBar from './components/TabBar.jsx'
import LeagueSwitcher from './components/LeagueSwitcher.jsx'
import Deck, { showsAll } from './components/Deck.jsx'
import PlayerSheet from './components/PlayerSheet.jsx'
import { MatchupSheet } from './components/Matchup.jsx'
import { StandingsSheet } from './components/Playoffs.jsx'
import SchedulePanel, { ScheduleTab } from './components/SchedulePanel.jsx'
import Contours from './components/Contours.jsx'
import PinLock from './components/PinLock.jsx'
import Icon from './components/Icon.jsx'
import { EmptyState, Notice } from './components/ui.jsx'
import TodayView from './views/TodayView.jsx'
import LineupView from './views/LineupView.jsx'
import NewsView from './views/NewsView.jsx'
import WaiversView from './views/WaiversView.jsx'
import TradeView from './views/TradeView.jsx'
import { useDashboard } from './lib/useDashboard.js'
import { usePullToRefresh } from './lib/usePullToRefresh.js'
import { useNow, useOnline, useScrolled, useVisible } from './lib/hooks.js'
import { useSetting } from './lib/storage.js'
import { useBackCloses } from './lib/backButton.js'
import { useSeenChanges } from './lib/seen.js'
import { allKickedOff, gamesOn, useLive, withLive } from './lib/live.js'
import { lineupReport, onGameClock, openSlots, resolvePlayer } from './lib/lineup.js'
import { matchupReport } from './lib/matchup.js'
import { byeReport } from './lib/byes.js'
import { prepReport } from './lib/prep.js'
import { ageMs, longAgo, timeAgo, updatedLabel } from './lib/format.js'

const TABS = {
  today: { label: 'Today', icon: 'today' },
  lineup: { label: 'Lineup', icon: 'lineup' },
  news: { label: 'News', icon: 'news' },
  waivers: { label: 'Waivers', icon: 'waivers' },
  trade: { label: 'Trade', icon: 'trade' }
}

// The Action is scheduled four times an hour, but GitHub runs scheduled workflows
// late or skips them when it is busy. A few hours behind is GitHub. A whole day
// behind means runs are failing, usually expired ESPN cookies, or GitHub switched
// the schedule off after 60 days without a commit.
const LATE_AFTER_MS = 3 * 60 * 60 * 1000
const STOPPED_AFTER_MS = 24 * 60 * 60 * 1000
// Around kickoff the workflow refreshes every ten minutes on its own, so half an
// hour without one means that loop stopped and is waiting on the schedule.
const GAME_DAY_LATE_MS = 30 * 60 * 1000
const TOAST_MS = 2600
// How long the toast and the pull's spinner take to leave. Matches styles.css.
const LEAVE_MS = 260
// Scores read straight from Sleeper count as live while the last answer is this fresh.
const LIVE_FRESH_MS = 3 * 60 * 1000

export default function App() {
  const { data, error, refreshing, cached, reload, locked, sealed, unlock, lock } = useDashboard()
  const [leagueId, setLeagueId] = useSetting('league', null)
  const [tab, setTab] = useSetting('tab', 'today')
  const [segment, setSegment] = useSetting('lineup-view', 'roster')
  const [position, setPosition] = useState('ALL')
  const [sheetPlayer, setSheetPlayer] = useState(null)
  const [matchupOpen, setMatchupOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [schedulePull, setSchedulePull] = useState(null)
  const [standingsOpen, setStandingsOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const [pulling, setPulling] = useState(false)
  const now = useNow()
  const scrolled = useScrolled()
  const online = useOnline()
  const visible = useVisible()

  // Sleeper leagues carry scores and lineups read from Sleeper since the refresh.
  const live = useLive(data, visible, now)
  const leagues = useMemo(() => withLive(data, live), [data, live])
  const league = leagues.find((entry) => entry.id === leagueId) || leagues[0] || null
  // What every screen says about a league, worked out once for each that is asked for.
  const reportsOf = useMemo(() => {
    const over = allKickedOff(data?.schedule, now)
    const made = new Map()
    return (entry) => {
      if (!made.has(entry)) {
        const report = lineupReport(entry.roster, now, { slots: openSlots(entry), over })
        // The points are as of the live answer when there is one, the refresh otherwise.
        const matchup = matchupReport(entry, entry.liveAt ? new Date(entry.liveAt).toISOString() : data.generatedAt, now)
        const byes = byeReport(entry, report, data.byeWeeks, data.week, now)
        made.set(entry, { report, matchup, byes, prep: prepReport(entry, matchup, report, byes, now) })
      }
      return made.get(entry)
    }
  }, [data, now])
  const { report, matchup, byes, prep } = league ? reportsOf(league) : {}
  // Your score each week, which shapes the contour rings behind the title.
  const weekly = useMemo(() => weeklyScores(league), [league])

  const tabs = useMemo(() => {
    if (!league) return []
    const keys = ['today', 'lineup', 'news', 'waivers']
    // Pricing a trade needs every team's roster, which not every league returns.
    if (league.teams?.length > 1) keys.push('trade')
    return keys.map((key) => ({ key, ...TABS[key], alert: key === 'today' && report?.urgentCount > 0 }))
  }, [league, report])

  const activeTab = tabs.some((entry) => entry.key === tab) ? tab : 'today'
  // The list of changes is on Today, so that is where they count as seen.
  const seen = useSeenChanges(data?.changes, league && visible && activeTab === 'today' ? league.id : null)

  const refresh = useCallback(async () => {
    const before = data?.generatedAt
    const next = await reload()
    const id = Date.now()
    if (!next) setToast({ id, icon: 'wifiOff', text: 'Could not refresh. Showing the last copy.' })
    else if (next.generatedAt === before) setToast({ id, icon: 'checkCircle', text: 'Already up to date' })
    else setToast({ id, icon: 'checkCircle', text: 'Updated' })
  }, [data, reload])

  const sheetOpen = Boolean(sheetPlayer) || matchupOpen || scheduleOpen || standingsOpen
  const refreshFromPull = () => {
    setPulling(true)
    refresh().finally(() => setPulling(false))
  }

  const selectTab = useCallback(
    (key) => {
      if (key === activeTab) {
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }
      setTab(key)
      window.scrollTo({ top: 0 })
    },
    [activeTab, setTab]
  )

  const navigate = useCallback(
    (key, nextSegment, nextPosition) => {
      if (nextSegment) setSegment(nextSegment)
      if (nextPosition) setPosition(nextPosition)
      setTab(key)
      window.scrollTo({ top: 0 })
    },
    [setSegment, setTab]
  )

  const openPlayer = useCallback((player) => setSheetPlayer(resolvePlayer(league, player)), [league])
  const closePlayer = useCallback(() => setSheetPlayer(null), [])
  const openMatchup = useCallback(() => setMatchupOpen(true), [])
  const closeMatchup = useCallback(() => setMatchupOpen(false), [])
  const closeSchedule = useCallback(() => setScheduleOpen(false), [])
  const closeStandings = useCallback(() => setStandingsOpen(false), [])
  const pullSchedule = useCallback((pull) => {
    if (pull) setScheduleOpen(true)
    setSchedulePull(pull)
  }, [])
  useBackCloses(sheetOpen, () => {
    closePlayer()
    closeMatchup()
    closeSchedule()
    closeStandings()
  })

  // A new week can take away the matchup or the standings while their sheet is open.
  const hasMatchup = Boolean(matchup)
  const hasStandings = Boolean(league?.playoffs)
  useEffect(() => {
    if (!hasMatchup) setMatchupOpen(false)
    if (!hasStandings) setStandingsOpen(false)
  }, [hasMatchup, hasStandings])

  useEffect(() => {
    if (!toast) return undefined
    const timer = toast.leaving
      ? setTimeout(() => setToast(null), LEAVE_MS)
      : setTimeout(() => setToast({ ...toast, leaving: true }), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  // Number keys switch tabs on a keyboard, the way Command and a number does on a Mac.
  useEffect(() => {
    const onKey = (event) => {
      if (sheetPlayer || matchupOpen || scheduleOpen || standingsOpen) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return
      const index = Number(event.key) - 1
      if (index >= 0 && index < tabs.length) selectTab(tabs[index].key)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tabs, selectTab, sheetPlayer, matchupOpen, scheduleOpen, standingsOpen])

  if (locked) return <PinLock onUnlock={unlock} />
  if (!data) return <Splash error={error} refreshing={refreshing} onRetry={reload} />

  if (!league) {
    return (
      <>
        <PullToRefresh onRefresh={refreshFromPull} enabled={!sheetOpen} indicator={false} />
        <main className="splash">
          <div>
            <EmptyState icon="lineup" title="No leagues loaded">
              {data.problems?.length
                ? data.problems.join(' ')
                : 'Check leagues.config.json and the latest workflow run on GitHub.'}
            </EmptyState>
          </div>
        </main>
      </>
    )
  }

  const age = ageMs(data.generatedAt, now)
  const gameDay = onGameClock(leagues, now)
  const liveScores = Boolean(league.liveAt) && now - league.liveAt < LIVE_FRESH_MS && gamesOn(data.schedule, now)
  // The saved copy shown while the first load is in flight is old by design, and
  // calling it late would flash a warning on every launch. A league whose scores
  // are live is not behind on game day either, until the rest is hours old.
  const late = gameDay && !liveScores ? GAME_DAY_LATE_MS : LATE_AFTER_MS
  const stale = !cached && age > late
  const stopped = age > STOPPED_AFTER_MS
  const title = TABS[activeTab].label

  return (
    <div className="app" data-platform={league.platform}>
      <div className="ambient" aria-hidden="true" inert={sheetOpen}>
        <Contours
          className="ambient-rings"
          values={weekly}
          seed={league.id}
          colors={league.platform === 'espn' ? ['#ff4fd8', '#ff7a2f', '#ffe24a'] : ['#8b5cff', '#2fe6ff', '#d7ff3f']}
          rings={18}
          x={0.86}
          y={0.12}
          outer={1.1}
        />
      </div>
      <div className="grain" aria-hidden="true" />

      <NavBar
        title={title}
        subtitle={league.name}
        scrolled={scrolled}
        refreshing={refreshing}
        onRefresh={refresh}
        onLock={sealed ? lock : null}
        inert={sheetOpen}
      />

      <PullToRefresh onRefresh={refreshFromPull} enabled={!sheetOpen} pulling={pulling} />

      <main className={activeTab === 'trade' ? 'page has-dock' : 'page'} inert={sheetOpen}>
        <header className="hero-title">
          <p className="eyebrow">
            Week {data.week} ·{' '}
            {liveScores ? (
              <span className="is-live">Live scores · synced {timeAgo(new Date(league.liveAt).toISOString(), now).toLowerCase()}</span>
            ) : (
              <span className={stale ? 'is-stale' : undefined}>{updatedLabel(data.generatedAt, now)}</span>
            )}
          </p>
          <h1 className="large-title">{title}</h1>
        </header>

        {/* On Today the leagues are a deck of cards, below, as long as all of them show. */}
        {!(activeTab === 'today' && showsAll(leagues.length)) && (
          <LeagueSwitcher leagues={leagues} activeId={league.id} onChange={setLeagueId} unseen={seen.counts} />
        )}

        {!online && (
          <Notice tone="blue" icon="wifiOff" title="You're offline">
            Showing data from {longAgo(data.generatedAt, now)}.
          </Notice>
        )}
        {online && stale && (
          <Notice title={`Last refreshed ${longAgo(data.generatedAt, now)}`}>
            {stopped
              ? 'The refresh may have stopped. Check the latest run in the Actions tab on GitHub.'
              : gameDay && age < LATE_AFTER_MS
                ? 'Refreshes around kickoff should arrive every 10 minutes. The next scheduled run restarts them.'
                : 'GitHub is running the scheduled refresh late. It usually catches up on its own.'}
          </Notice>
        )}
        {activeTab === 'today' && data.problems?.length > 0 && (
          <Notice tone="red" title="Some data did not load">
            {data.problems.join(' ')}
          </Notice>
        )}

        {activeTab === 'today' && (
          <div className="view">
            <Deck
              leagues={leagues}
              activeId={league.id}
              reportsOf={reportsOf}
              now={now}
              unseen={seen.counts}
              blocked={sheetOpen}
              onChange={setLeagueId}
              onOpen={openMatchup}
            />
          </div>
        )}
        <div key={`${activeTab}:${league.id}`} className={activeTab === 'today' ? 'view is-below' : 'view'}>
          {activeTab === 'today' && (
            <TodayView
              league={league}
              report={report}
              byes={byes}
              changes={data.changes || []}
              seenSince={seen.since(league.id)}
              news={data.news || []}
              now={now}
              onOpenPlayer={openPlayer}
              onOpenStandings={() => setStandingsOpen(true)}
              onNavigate={navigate}
            />
          )}
          {activeTab === 'lineup' && (
            <LineupView
              league={league}
              report={report}
              byes={byes}
              segment={segment}
              onSegment={setSegment}
              now={now}
              blocked={sheetOpen}
              onOpenPlayer={openPlayer}
              onNavigate={navigate}
            />
          )}
          {activeTab === 'news' && (
            <NewsView news={data.news || []} league={league} now={now} onOpenPlayer={openPlayer} />
          )}
          {activeTab === 'waivers' && (
            <WaiversView league={league} position={position} onPosition={setPosition} onOpenPlayer={openPlayer} />
          )}
          {activeTab === 'trade' && <TradeView league={league} />}
        </div>
      </main>

      <TabBar tabs={tabs} active={activeTab} onChange={selectTab} inert={sheetOpen} />

      <PlayerSheet
        player={sheetPlayer}
        news={data.news || []}
        receptionPoints={league.receptionPoints}
        pickReport={league.pickReport}
        byeWeeks={data.byeWeeks}
        week={data.week}
        scheduleKnown={report.scheduleKnown}
        onClose={closePlayer}
        now={now}
      />
      <MatchupSheet open={matchupOpen} matchup={matchup} prep={prep} live={Boolean(league.liveAt)} now={now} onClose={closeMatchup} />
      <StandingsSheet open={standingsOpen} picture={league.playoffs} week={data.week} onClose={closeStandings} />
      {data.schedule?.games?.length > 0 && (
        <ScheduleTab onOpen={() => setScheduleOpen(true)} onPull={pullSchedule} inert={sheetOpen && !schedulePull} />
      )}
      <SchedulePanel
        open={scheduleOpen}
        onClose={closeSchedule}
        pull={schedulePull}
        schedule={data.schedule}
        later={data.laterSchedules}
        league={league}
        now={now}
      />

      {toast && (
        <div key={toast.id} className={toast.leaving ? 'toast glass is-leaving' : 'toast glass'} data-icon={toast.icon} role="status">
          <Icon name={toast.icon} strokeWidth={2.2} />
          {toast.text}
        </div>
      )}
    </div>
  )
}

/**
 * The pull gesture and the spinner that follows it. The distance changes on every
 * move of the finger, so it is kept in here, where a drag redraws the spinner
 * and not the whole app.
 */
function PullToRefresh({ onRefresh, enabled, pulling = false, indicator = true }) {
  const pull = usePullToRefresh(onRefresh, enabled)
  const busy = pull.distance > 0 || pulling
  // It leaves from where it was: back up after a pull let go too soon, or shrinking
  // away in its place once the answer is in.
  const last = useRef('')
  if (busy) last.current = pulling ? 'is-done' : 'is-back'
  const [here, setHere] = useState(false)
  if (busy && !here) setHere(true)
  useEffect(() => {
    if (busy || !here) return undefined
    const timer = setTimeout(() => setHere(false), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [busy, here])

  if (!indicator || (!busy && !here)) return null
  return (
    <div
      className={pulling ? 'ptr glass is-spinning' : busy ? 'ptr glass' : `ptr glass ${last.current}`}
      style={
        busy
          ? {
              transform: `translateY(${pulling ? 44 : pull.distance - 20}px)`,
              opacity: pulling ? 1 : pull.progress,
              // One whole turn by the time it lets go, where the spinning takes over.
              ...(pulling ? {} : { '--turn': `${pull.progress * 360}deg` })
            }
          : undefined
      }
      aria-hidden="true"
    >
      <Icon name="refresh" strokeWidth={2.2} />
    </div>
  )
}

const ERRORS = {
  missing: {
    icon: 'sparkles',
    title: 'No league data yet',
    text: 'Run npm run refresh locally, or check the latest workflow run on GitHub for what failed.'
  },
  offline: {
    icon: 'wifiOff',
    title: "You're offline",
    text: 'Connect to the internet to load your leagues.'
  },
  corrupt: {
    icon: 'alert',
    title: 'The data file could not be read',
    text: 'The last refresh wrote something that is not valid JSON. The next run should replace it.'
  },
  server: {
    icon: 'alert',
    title: 'Could not load your leagues',
    text: 'The site answered with an error.'
  },
  network: {
    icon: 'wifiOff',
    title: 'Could not load your leagues',
    text: 'The request did not reach the site. Check your connection.'
  }
}

// The outline of the app, already on screen from index.html before this script
// arrived. React takes it over as it stands, so nothing moves or starts again.
const OUTLINE = document.querySelector('#root > div').innerHTML

function Splash({ error, refreshing, onRetry }) {
  if (!error) {
    return <div dangerouslySetInnerHTML={{ __html: OUTLINE }} />
  }

  const copy = ERRORS[error.kind] || ERRORS.network
  return (
    <main className="splash">
      <div>
        <EmptyState
          icon={copy.icon}
          title={copy.title}
          action={
            error.kind !== 'missing' && (
              <button type="button" className="btn press" onClick={onRetry} disabled={refreshing}>
                <Icon name="refresh" strokeWidth={2.4} />
                Try again
              </button>
            )
          }
        >
          {copy.text}
          {error.status ? ` (HTTP ${error.status})` : ''}
        </EmptyState>
      </div>
    </main>
  )
}

/** Your team's score in each finished week, in week order, from the league's results. */
function weeklyScores(league) {
  const mine = String((league?.teams || []).find((team) => team.isMine)?.teamId ?? '')
  return (league?.results || [])
    .filter((game) => String(game.a) === mine || String(game.b) === mine)
    .sort((a, b) => a.week - b.week)
    .map((game) => (String(game.a) === mine ? game.aPoints : game.bPoints))
}
