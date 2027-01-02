import { useState } from 'react'
import { pictureSources } from '../lib/pictures.js'

/**
 * A player's headshot on a disc tinted with their position color. ESPN does not
 * have a headshot for everyone, and a broken image looks worse than none, so a
 * failed load falls back to initials. Team defenses show the team logo, which is
 * contained rather than cropped.
 */
export default function Portrait({ player, size }) {
  const [failed, setFailed] = useState([])
  const isLogo = player.position === 'DEF'
  const className = ['avatar', size && `avatar-${size}`, isLogo && 'is-logo'].filter(Boolean).join(' ')

  const src = pictureSources(player.image, { large: size === 'lg' }).find((source) => !failed.includes(source))
  if (!src) {
    return (
      <span className={className} data-pos={player.position || undefined} aria-hidden="true">
        <span className="avatar-initials">{initials(player.name)}</span>
      </span>
    )
  }

  return (
    <span className={className} data-pos={player.position || undefined} aria-hidden="true">
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed((sources) => [...sources, src])} />
    </span>
  )
}

function initials(name = '') {
  return String(name)
    .replace(/\b(jr|sr|ii|iii|iv)\.?$/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
}
