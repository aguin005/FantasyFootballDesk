/**
 * ESPN's pictures at the size they are shown.
 *
 * The files the data links to are far larger than the app draws them: a photo is
 * 600 by 436 and about 260 KB, for a circle 42 points wide. ESPN's own resizer
 * sends the same picture smaller. Sizes here are in pixels, for a screen with
 * three to a point.
 */
const HOST = 'https://a.espncdn.com'
// 42 points, plus the 22% a photo reaches past its circle in styles.css.
const PHOTO = [212, 154]
// The same for the 76 point circle on the player sheet.
const LARGE_PHOTO = [384, 279]
const LOGO = [96, 96]
const LARGE_LOGO = [174, 174]

/** The addresses to try for a picture, in order: ESPN's resized copy, then the file itself. */
export function pictureSources(url, { large = false } = {}) {
  if (!url) return []
  if (!url.startsWith(`${HOST}/i/`)) return [url]
  const [width, height] = url.includes('/teamlogos/') ? (large ? LARGE_LOGO : LOGO) : large ? LARGE_PHOTO : PHOTO
  return [`${HOST}/combiner/i?img=${url.slice(HOST.length)}&w=${width}&h=${height}`, url]
}
