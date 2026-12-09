import { blend, radii, ringPath, waves } from './contours.js'
import { summaryLines } from './wrapped.js'

/**
 * The summary card as an image, sized for a story post, and the way to hand it
 * to the phone: the share sheet where the browser offers one for files, and a
 * download everywhere else. Drawn on a canvas with the same contour math as the
 * screen, so the card matches the slide it came from.
 */

const WIDTH = 1080
const HEIGHT = 1920
const DISPLAY = "'Bricolage Grotesque Variable', 'Arial Black', system-ui, sans-serif"
const BODY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"
const COLORS = ['#d7ff3f', '#ff4fd8', '#3d7bff']

/** The card as a PNG blob. */
export async function shareImage(story) {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  // The display face is loaded on first use, and a canvas draws with whatever is
  // ready, so it is asked for before any text goes down.
  await document.fonts?.load?.(`800 120px ${DISPLAY}`).catch(() => {})

  context.fillStyle = '#07060b'
  context.fillRect(0, 0, WIDTH, HEIGHT)
  glow(context, WIDTH * 0.2, HEIGHT * 0.18, '#8b5cff')
  glow(context, WIDTH * 0.9, HEIGHT * 0.62, '#ff4fd8')

  // The rings, centered high so they wrap the title.
  const list = waves(story.weekly.map((week) => week.points), story.league.name)
  const scale = (WIDTH * 1.6) / 400
  context.save()
  context.translate(WIDTH / 2 - 200 * scale, HEIGHT * 0.25 - 200 * scale)
  context.scale(scale, scale)
  const sizes = radii(18, 10, 380)
  sizes.forEach((radius, index) => {
    const depth = index / (sizes.length - 1)
    context.strokeStyle = blend(COLORS, depth)
    context.globalAlpha = 0.9 - depth * 0.5
    context.lineWidth = 2.2 / scale
    context.stroke(new Path2D(ringPath(200, 200, radius, list, 0, depth)))
  })
  context.restore()
  context.globalAlpha = 1

  context.textAlign = 'center'
  context.fillStyle = '#d7ff3f'
  context.font = `800 300px ${DISPLAY}`
  context.fillText(story.season, WIDTH / 2, HEIGHT * 0.27)
  context.fillStyle = '#f6f3ff'
  context.font = `800 150px ${DISPLAY}`
  context.fillText('WRAPPED', WIDTH / 2, HEIGHT * 0.27 + 150)

  context.textAlign = 'left'
  const left = 90
  const inner = WIDTH - left * 2
  fitText(context, story.league.teamName, left, HEIGHT * 0.53, inner, 76, DISPLAY, '#f6f3ff')
  context.font = `500 34px ${BODY}`
  context.fillStyle = 'rgba(246, 243, 255, 0.66)'
  context.fillText(`${story.league.name} · ${story.movie.record}`, left, HEIGHT * 0.53 + 54)

  // Two columns, three rows, the way the card on screen reads.
  const column = (inner - 40) / 2
  summaryLines(story).slice(0, 6).forEach(([label, value], index) => {
    const x = left + (index % 2) * (column + 40)
    const y = HEIGHT * 0.63 + Math.floor(index / 2) * 160
    context.font = `700 28px ${BODY}`
    context.fillStyle = 'rgba(246, 243, 255, 0.58)'
    context.fillText(label.toUpperCase(), x, y)
    fitText(context, value, x, y + 62, column, 50, DISPLAY, '#f6f3ff')
  })

  context.font = `600 28px ${BODY}`
  context.fillStyle = 'rgba(246, 243, 255, 0.45)'
  context.fillText('League Desk', left, HEIGHT - 80)

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be drawn'))), 'image/png'))
}

/**
 * Shares the card, or saves it where the browser cannot share files. Resolves
 * to what happened: 'shared', 'saved', or 'cancelled' when the share sheet was
 * closed without picking anything.
 */
export async function shareStory(story) {
  const blob = await shareImage(story)
  const file = new File([blob], `wrapped-${story.season}.png`, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `My ${story.season} season, wrapped` })
      return 'shared'
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled'
      throw error
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
  return 'saved'
}

function glow(context, x, y, color) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, WIDTH * 0.8)
  gradient.addColorStop(0, `${color}66`)
  gradient.addColorStop(1, `${color}00`)
  context.fillStyle = gradient
  context.fillRect(0, 0, WIDTH, HEIGHT)
}

/** Text at the largest size up to size that fits in width. */
function fitText(context, text, x, y, width, size, family, color) {
  let current = size
  context.font = `800 ${current}px ${family}`
  while (current > 24 && context.measureText(text).width > width) {
    current -= 2
    context.font = `800 ${current}px ${family}`
  }
  context.fillStyle = color
  context.fillText(text, x, y)
}
