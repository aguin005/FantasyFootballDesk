import { useState } from 'react'
import { teamLogos } from '../lib/teams.js'

/**
 * A team's logo, the version ESPN draws for dark backgrounds, since the app is
 * dark in every appearance. If that file fails it falls back to the standard
 * one, and if that fails too, to the abbreviation, so a blocked image never
 * leaves a broken icon behind.
 */
export default function TeamLogo({ team, size = 24 }) {
  const [stage, setStage] = useState('dark')
  const { light, dark } = teamLogos(team)
  const style = { '--logo': `${size}px` }

  if (stage === 'text') {
    return (
      <span className="team-logo is-text" style={style} aria-hidden="true">
        {team}
      </span>
    )
  }

  return (
    <span className="team-logo" style={style} aria-hidden="true">
      <img
        key={stage}
        src={stage === 'dark' ? dark : light}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setStage(stage === 'dark' ? 'light' : 'text')}
      />
    </span>
  )
}
