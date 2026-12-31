import { useEffect, useLayoutEffect, useRef } from 'react'
import { glide } from './ui.jsx'

/**
 * One chip per league. The badge counts the changes you have not seen yet in
 * leagues you are not looking at, so something happening elsewhere is never out
 * of sight.
 */
export default function LeagueSwitcher({ leagues, activeId, onChange, unseen }) {
  // The app opens on the league you left it on, which can be past the edge.
  const row = useRef(null)
  useLayoutEffect(() => {
    const chosen = row.current?.querySelector('[aria-checked="true"]')
    if (!chosen) return
    const box = row.current.getBoundingClientRect()
    const chip = chosen.getBoundingClientRect()
    if (chip.right > box.right) row.current.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2
  }, [])

  // One you pick comes in whole, with the next league showing beside it.
  const picked = useRef(activeId)
  useEffect(() => {
    if (picked.current === activeId) return
    picked.current = activeId
    const box = row.current?.getBoundingClientRect()
    const chip = row.current?.querySelector('[aria-checked="true"]').getBoundingClientRect()
    if (chip) glide(row.current, chip.left - box.left - (box.width - chip.width) / 2)
  }, [activeId])

  if (leagues.length < 2) return null

  return (
    <div className="leagues" role="radiogroup" aria-label="Leagues" ref={row}>
      {leagues.map((league) => {
        const on = league.id === activeId
        const count = on ? 0 : unseen?.get(league.id) || 0
        return (
          <button
            key={league.id}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? 'league-chip press is-active' : 'league-chip press'}
            data-platform={league.platform}
            onClick={() => onChange(league.id)}
          >
            <span className="platform-dot" aria-label={league.platform === 'espn' ? 'ESPN' : 'Sleeper'} />
            <span className="league-label">{league.name}</span>
            <span className="league-record">{league.record}</span>
            {count > 0 && (
              <span className="count-badge" aria-label={`${count} new changes`}>
                {count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
