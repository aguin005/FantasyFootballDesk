import { useState } from 'react'
import Icon from '../components/Icon.jsx'
import Portrait from '../components/Portrait.jsx'
import { Section, LinkButton, PlayerRow, Pill, ScoreRing, EmptyState } from '../components/ui.jsx'
import { clockTime, formatPoints, localDayKey, shortAgo, timeAgo, signed, plural, weekday } from '../lib/format.js'
import { coversRoster, slotOf } from '../lib/lineup.js'
import { MatchupCard } from '../components/Matchup.jsx'
import { PlayoffCard } from '../components/Playoffs.jsx'
import { topPickLine } from '../lib/picks.js'
import { coverFor, coverLine } from '../lib/byes.js'
import { isUnseen } from '../lib/seen.js'
import { factorPhrase, weatherAdvice, weatherAlerts, weatherIcon } from '../lib/weather.js'

const CHANGE_KINDS = {
  downgrade: { label: 'Injury', tone: 'red' },
  upgrade: { label: 'Healthier', tone: 'green' },
  news: { label: 'News', tone: 'blue' },
  added: { label: 'Added', tone: 'green' },
  dropped: { label: 'Dropped' },
  waiver: { label: 'Pickup', tone: 'purple' }
}

const REASON_TEXT = { out: 'is out', doubtful: 'is doubtful', bye: 'is on bye', noteam: 'has no NFL team' }

const SCORING = {
  H2H_POINTS: 'Head to head points',
  H2H_CATEGORY: 'Head to head categories',
  TOTAL_POINTS: 'Total points',
  ROTO: 'Rotisserie'
}

/**
 * The first screen. It answers the questions you open the app with, in order:
 * how is my matchup going, is my lineup safe, what changed since I last looked,
 * and is there anyone worth grabbing. Every block links through to the detail.
 */
export default function TodayView({
  league,
  report,
  byes,
  matchup,
  prep,
  changes,
  seenSince,
  news,
  now,
  onOpenPlayer,
  onOpenMatchup,
  onOpenStandings,
  onNavigate
}) {
  const leagueChanges = changes.filter((entry) => entry.leagueId === league.id)
  const rosterIds = new Set(league.roster.map((player) => player.playerId))
  // Free agents stepping into the role of one of your own injured players.
  const handcuffs = (league.waivers || []).filter((player) => coversRoster(player, rosterIds))
  const leagueNews = news.filter((item) => item.players.some((player) => player.leagueId === league.id))

  return (
    <>
      {matchup ? (
        <MatchupCard
          matchup={matchup}
          league={league}
          prep={prep}
          nextKickoff={report.nextKickoff}
          onOpen={onOpenMatchup}
        />
      ) : (
        <Summary league={league} report={report} now={now} />
      )}
      <LineupCheck
        report={report}
        byes={byes}
        handcuffs={handcuffs}
        weather={weatherAlerts(league.roster, now)}
        onOpenPlayer={onOpenPlayer}
        onNavigate={onNavigate}
      />
      <PlayoffCard picture={league.playoffs} onOpen={onOpenStandings} />
      <ByesNextWeek byes={byes} onNavigate={onNavigate} />
      <Changes entries={leagueChanges} seenSince={seenSince} now={now} onOpenPlayer={onOpenPlayer} />

      {league.waivers?.length > 0 && (
        <Section
          title="Top pickups"
          id="today-pickups"
          action={<LinkButton onClick={() => onNavigate('waivers')}>See all</LinkButton>}
          foot={topPickLine(league.pickReport)}
        >
          <div className="card">
            <ul className="list">
              {league.waivers.slice(0, 3).map((player) => (
                <li key={player.playerId}>
                  <PlayerRow
                    player={player}
                    sub={[player.position, player.team, player.reasons?.[0]].filter(Boolean).join(' · ')}
                    badge={player.opportunity ? <Pill tone="green">Next up</Pill> : null}
                    trail={<ScoreRing value={player.score} />}
                    onSelect={onOpenPlayer}
                    chevron={false}
                  />
                </li>
              ))}
            </ul>
          </div>
        </Section>
      )}

      {leagueNews.length > 0 && (
        <Section
          title="Latest news"
          id="today-news"
          action={<LinkButton onClick={() => onNavigate('news')}>See all</LinkButton>}
        >
          <div className="card">
            <ul className="list">
              {leagueNews.slice(0, 3).map((item) => (
                <li key={item.url || item.headline}>
                  <a className="story-link" href={item.url || undefined} target="_blank" rel="noreferrer">
                    <span className="story-meta">
                      {item.source}
                      {item.published ? ` · ${timeAgo(item.published, now)}` : ''}
                    </span>
                    <span className="story-title">{item.headline}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </Section>
      )}
    </>
  )
}

function Summary({ league, report, now }) {
  const { progress, starters } = report
  const toPlay = progress.upcoming + progress.live
  const scoring = SCORING[league.scoring] || league.scoring
  const next = report.nextKickoff

  return (
    <section className="section" aria-label="Your team">
      <div className="card summary">
        <h2 className="summary-team">{league.teamName}</h2>
        <p className="summary-league">{[league.name, league.record, scoring].filter(Boolean).join(' · ')}</p>

        <div className="summary-stats">
          <div className="summary-stat">
            <span className="stat-label">Projected</span>
            <span className="stat-value">{report.hasProjections ? formatPoints(report.projectedTotal) : '-'}</span>
          </div>
          <div className="summary-stat">
            <span className="stat-label">To play</span>
            <span className="stat-value">
              {report.scheduleKnown ? toPlay : '-'}
              {report.scheduleKnown && <small>/{starters.length}</small>}
            </span>
          </div>
          <div className="summary-stat">
            <span className="stat-label">Next up</span>
            <span className={next ? 'stat-value is-text' : 'stat-value'}>
              {next ? clockTime(next) : report.scheduleKnown && toPlay === 0 ? 'Done' : '-'}
            </span>
            {next && <span className="stat-caption">{dayWord(next, now)}</span>}
          </div>
        </div>

        {report.scheduleKnown && starters.length > 0 && (
          <>
            <div className="progress" role="img" aria-label={`${progress.played} played, ${progress.live} in progress, ${progress.upcoming} still to play`}>
              {progress.played > 0 && <span className="is-played" style={{ flexGrow: progress.played }} />}
              {progress.live > 0 && <span className="is-live" style={{ flexGrow: progress.live }} />}
              {progress.upcoming > 0 && <span className="is-upcoming" style={{ flexGrow: progress.upcoming }} />}
            </div>
            <div className="legend">
              <span style={{ '--dot': 'var(--label-3)' }}>{progress.played} played</span>
              {progress.live > 0 && <span style={{ '--dot': 'var(--green)' }}>{progress.live} in progress</span>}
              <span style={{ '--dot': 'var(--tint)' }}>{progress.upcoming} to play</span>
              {progress.bye > 0 && <span style={{ '--dot': 'var(--orange)' }}>{progress.bye} on bye</span>}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/** "Today", "Tomorrow", or the weekday, for the next kickoff. */
function dayWord(iso, now) {
  const day = localDayKey(iso)
  if (day === localDayKey(new Date(now).toISOString())) return 'Today'
  if (day === localDayKey(new Date(now + 24 * 60 * 60 * 1000).toISOString())) return 'Tomorrow'
  return weekday(iso)
}

function LineupCheck({ report, byes, handcuffs, weather, onOpenPlayer, onNavigate }) {
  const urgent = report.swaps.filter((swap) => swap.urgent)
  const upgrades = report.swaps.filter((swap) => !swap.urgent)
  const nothing =
    urgent.length + upgrades.length + report.stranded.length + report.empty.length + report.watch.length + handcuffs.length + weather.length === 0
  const allLocked = report.scheduleKnown && report.progress.upcoming === 0 && report.starters.length > 0

  return (
    <Section
      title="Lineup check"
      id="today-lineup"
      action={<LinkButton onClick={() => onNavigate('lineup', 'startsit')}>Start / sit</LinkButton>}
    >
      {nothing ? (
        <div className="card all-clear">
          <span className="icon-disc" data-tone="green">
            <Icon name="check" strokeWidth={2.6} />
          </span>
          <div>
            <strong>{allLocked ? 'Every game has kicked off' : 'Your lineup is set'}</strong>
            <p>
              {allLocked
                ? 'Nothing left to change this week.'
                : 'Every starter is playing and is your best projected option.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="card">
          <ul className="list">
            {report.empty.map(({ slot, replacement }, index) => (
              <li key={`empty-${index}`}>
                <AlertRow
                  tone="red"
                  icon="alert"
                  title={`Nobody is in your ${slot} spot`}
                  sub={
                    replacement
                      ? `Start ${replacement.name}${replacement.projected != null ? `, ${formatPoints(replacement.projected)} projected` : ''}`
                      : `Nobody on your bench can play ${slot}. Check waivers.`
                  }
                  onClick={() => (replacement ? onNavigate('lineup', 'startsit') : onNavigate('waivers', null, slot))}
                />
              </li>
            ))}
            {urgent.map(({ starter, replacement, reason }) => {
              // A bye can call for a free agent who projects clearly higher.
              const pickup = reason === 'bye' ? coverFor(byes, starter.playerId)?.pickup : null
              return (
                <li key={starter.playerId}>
                  <AlertRow
                    tone="red"
                    icon="alert"
                    title={`${starter.name} ${REASON_TEXT[reason]}`}
                    sub={
                      pickup
                        ? `Pick up ${pickup.player.name}, ${formatPoints(pickup.projected)} projected, or start ${replacement.name} at ${slotOf(starter)}`
                        : `Start ${replacement.name} at ${slotOf(starter)}${replacement.projected != null ? `, ${formatPoints(replacement.projected)} projected` : ''}`
                    }
                    onClick={() => onNavigate('lineup', pickup ? 'byes' : 'startsit')}
                  />
                </li>
              )
            })}
            {report.stranded.map(({ starter, reason }) => {
              const pickup = reason === 'bye' ? coverFor(byes, starter.playerId)?.pickup : null
              return (
                <li key={starter.playerId}>
                  <AlertRow
                    tone="red"
                    icon="alert"
                    title={`${starter.name} ${REASON_TEXT[reason]}`}
                    sub={
                      pickup
                        ? `Nobody on your bench can play ${slotOf(starter)}. Pick up ${pickup.player.name}, ${formatPoints(pickup.projected)} projected.`
                        : `Nobody on your bench can play ${slotOf(starter)}. Check waivers.`
                    }
                    onClick={() => (pickup ? onNavigate('lineup', 'byes') : onNavigate('waivers', null, starter.position))}
                  />
                </li>
              )
            })}
            {handcuffs.map((player) => (
              <li key={player.playerId}>
                <AlertRow
                  tone="green"
                  icon="waivers"
                  title={`Pick up ${player.name}`}
                  sub={`${player.opportunity.note}. Available in this league.`}
                  onClick={() => onNavigate('waivers', null, player.position)}
                />
              </li>
            ))}
            {report.watch.map(({ starter, backup }) => (
              <li key={starter.playerId}>
                <AlertRow
                  tone="orange"
                  icon="clock"
                  title={`${starter.name} is questionable`}
                  sub={backup ? `Check before kickoff. ${backup.name} is your backup.` : 'Check before kickoff.'}
                  onClick={() => onOpenPlayer(starter)}
                />
              </li>
            ))}
            {weather.map(({ weather: forecast, players }) => (
              <li key={players[0].playerId}>
                <AlertRow
                  tone="orange"
                  icon={weatherIcon(forecast)}
                  title={`Bad weather for ${nameList(players)}`}
                  sub={`${factorPhrase(forecast)}. ${weatherAdvice(forecast, players[0].position) || ''}`.trim()}
                  onClick={() => onOpenPlayer(players[0])}
                />
              </li>
            ))}
            {upgrades.length > 0 && (
              <li>
                <AlertRow
                  tone="green"
                  icon="trendUp"
                  title={`${plural(upgrades.length, 'upgrade')} available`}
                  sub={`${signed(upgrades.reduce((sum, swap) => sum + swap.gain, 0))} projected points`}
                  onClick={() => onNavigate('lineup', 'startsit')}
                />
              </li>
            )}
          </ul>
        </div>
      )}
    </Section>
  )
}

/**
 * Next week's byes among your starters, a week ahead, while there is still time
 * to claim a replacement before waivers run.
 */
function ByesNextWeek({ byes, onNavigate }) {
  const week = byes?.weeks.find((entry) => entry.offset === 1)
  if (!week?.out.length) return null
  return (
    <Section
      title="Byes next week"
      id="today-byes"
      action={<LinkButton onClick={() => onNavigate('lineup', 'byes')}>Byes</LinkButton>}
    >
      <div className="card">
        <ul className="list">
          {week.out.map((entry) => (
            <li key={entry.player.playerId}>
              <AlertRow
                tone={entry.pickup || entry.needed ? 'orange' : undefined}
                icon="calendar"
                title={`${entry.player.name} is on bye in week ${week.week}`}
                sub={entry.pickup ? `${coverLine(entry)}. Claim before waivers run.` : coverLine(entry)}
                onClick={() => onNavigate('lineup', 'byes')}
              />
            </li>
          ))}
        </ul>
      </div>
    </Section>
  )
}

/** "Josh Allen", "Josh Allen and Brandon Aubrey", or a longer list with commas. */
function nameList(players) {
  const names = players.map((player) => player.name)
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function AlertRow({ tone, icon, title, sub, onClick }) {
  return (
    <button type="button" className="row" onClick={onClick}>
      <span className="icon-disc" data-tone={tone}>
        <Icon name={icon} strokeWidth={2.4} />
      </span>
      <span className="row-body">
        <span className="row-main">
          <span className="row-title is-wrap">
            <span className="name">{title}</span>
          </span>
          <span className="row-note">{sub}</span>
        </span>
        <Icon name="chevronRight" className="chev" strokeWidth={2.6} />
      </span>
    </button>
  )
}

function Changes({ entries, seenSince, now, onOpenPlayer }) {
  const [expanded, setExpanded] = useState(false)
  // What you have not seen leads, so it is never below the fold of five. Within
  // each group the refresh's order stands: starters, then severity, then newest.
  const ordered = [...entries].sort((a, b) => Number(isUnseen(b, seenSince)) - Number(isUnseen(a, seenSince)))
  const visible = expanded ? ordered : ordered.slice(0, 5)
  const fresh = entries.filter((entry) => isUnseen(entry, seenSince)).length

  return (
    <Section
      title="What changed"
      id="today-changes"
      action={
        entries.length > 5 ? (
          <LinkButton icon={expanded ? null : 'chevronDown'} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : `Show all ${entries.length}`}
          </LinkButton>
        ) : (
          fresh > 0 && <span className="section-meta">{fresh} new</span>
        )
      }
    >
      <div className="card">
        {entries.length === 0 ? (
          <EmptyState icon="checkCircle" title="Quiet day">
            Nothing has changed on this roster in the last 24 hours.
          </EmptyState>
        ) : (
          <ul className="list">
            {visible.map((entry) => {
              const kind = CHANGE_KINDS[entry.kind] || { label: entry.kind }
              return (
                <li key={entry.key}>
                  <button
                    type="button"
                    className={isUnseen(entry, seenSince) ? 'row' : 'row is-dim'}
                    data-pos={entry.position || undefined}
                    onClick={() => onOpenPlayer({ ...entry, context: 'change' })}
                  >
                    <Portrait player={entry} />
                    <span className="row-body">
                      <span className="row-main">
                        <span className="row-title">
                          <span className="name">{entry.name}</span>
                          <Pill tone={kind.tone}>{kind.label}</Pill>
                        </span>
                        <span className="row-note">{entry.detail}</span>
                      </span>
                      <span className="row-trail">
                        <span className="row-caption" title={timeAgo(entry.detectedAt, now)}>
                          {shortAgo(entry.detectedAt, now)}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Section>
  )
}
