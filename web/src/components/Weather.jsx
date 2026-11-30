import Icon from './Icon.jsx'
import { weatherIcon, weatherImpact, weatherLine } from '../lib/weather.js'

/**
 * A game's weather on one line: an icon and "38° · Rain 70% · Wind 18 mph", or
 * "Indoors" under a roof. Weather strong enough to matter is tinted, orange when
 * it might and red when it should change a lineup decision. Nothing renders when
 * there is no forecast yet.
 */
export default function WeatherLine({ weather, className }) {
  const text = weatherLine(weather)
  if (!text) return null
  const icon = weatherIcon(weather)
  const impact = weatherImpact(weather)
  return (
    <span className={['weather', className].filter(Boolean).join(' ')} data-impact={impact || undefined}>
      {icon && <Icon name={icon} strokeWidth={2.2} />}
      <span>{text}</span>
    </span>
  )
}
