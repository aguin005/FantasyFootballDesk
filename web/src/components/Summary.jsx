import { clockTime, formatPoints, localDayKey, weekday } from '../lib/format.js'

const SCORING = {
  H2H_POINTS: 'Head to head points',
  H2H_CATEGORY: 'Head to head categories',
  TOTAL_POINTS: 'Total points',
  ROTO: 'Rotisserie'
}

/** What a league shows in a week without a matchup: a bye, the playoffs once you are out, or a total points league. */
export default function Summary({ league, report, now }) {
  const { progress, starters } = report
  const toPlay = progress.upcoming + progress.live
  const scoring = SCORING[league.scoring] || league.scoring
  const next = report.nextKickoff

  return (
    <div className="summary" role="group" aria-label="Your team">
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
  )
}

/** "Today", "Tomorrow", or the weekday, for the next kickoff. */
function dayWord(iso, now) {
  const day = localDayKey(iso)
  if (day === localDayKey(new Date(now).toISOString())) return 'Today'
  if (day === localDayKey(new Date(now + 24 * 60 * 60 * 1000).toISOString())) return 'Tomorrow'
  return weekday(iso)
}
