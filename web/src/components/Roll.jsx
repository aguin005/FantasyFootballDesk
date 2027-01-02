import { useState } from 'react'

/**
 * A number that rolls over to its new value when it changes on screen, up when it
 * grew and down when it fell, digit by digit. Between changes it is plain text, and
 * the old digits are drawn by the stylesheet, so nothing ever reads them out.
 */
export default function Roll({ children }) {
  const text = String(children)
  const [shown, setShown] = useState({ text, old: null })
  if (text !== shown.text) setShown({ text, old: shown.text })
  if (shown.old == null) return text

  const up = parseFloat(text) >= parseFloat(shown.old) || shown.old === '-'
  // Lined up at the end, where the decimals are.
  const old = shown.old.padStart(text.length).slice(-text.length)
  return (
    <span key={`${shown.old}>${text}`} className={up ? 'roll' : 'roll is-down'} onAnimationEnd={() => setShown({ text, old: null })}>
      {[...text].map((digit, index) =>
        digit === old[index] ? (
          digit
        ) : (
          <span key={index} className="roll-window">
            <span className="roll-digit" data-old={old[index].trim()}>
              {digit}
            </span>
          </span>
        )
      )}
    </span>
  )
}
