import { useState } from 'react'
import { pictureSources } from '../lib/pictures.js'
import { teamLogos } from '../lib/teams.js'

/**
 * A team's logo, the version ESPN draws for dark backgrounds, since the app is
 * dark in every appearance. If that file fails it falls back to the standard
 * one, and if that fails too, to the abbreviation, so a blocked image never
 * leaves a broken icon behind.
 */
export default function TeamLogo({ team, size = 24 }) {
  const [failed, setFailed] = useState([])
  const { light, dark } = teamLogos(team)
  const style = { '--logo': `${size}px` }
  const src = [dark, light].flatMap((logo) => pictureSources(logo)).find((source) => !failed.includes(source))

  if (!src) {
    return (
      <span className="team-logo is-text" style={style} aria-hidden="true">
        {team}
      </span>
    )
  }

  return (
    <span className="team-logo" style={style} aria-hidden="true">
      <img key={src} src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed((sources) => [...sources, src])} />
    </span>
  )
}
