import assert from 'node:assert/strict'
import { dashboard, open, text } from './helpers.mjs'

// New scores roll over to where they are now. Early Sunday afternoon of week 9.
const SUNDAY = '2026-11-08T19:30:00Z'

export default async function run(browser) {
  const errors = []
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const data = dashboard()
    data.generatedAt = SUNDAY
    for (const league of data.leagues) Object.assign(league.matchup, { score: 27.9, opponentScore: 30.4 })
    const { context, page } = await open(browser, data, { errors, at: SUNDAY, reducedMotion })
    const scores = page.locator('.is-front .matchup-score')
    assert.deepEqual(await scores.allInnerTexts(), ['27.9', '30.4'])
    assert.equal(await page.locator('.roll').count(), 0, 'nothing rolls on the way in')
    const boxes = () => scores.evaluateAll((nodes) => nodes.map((node) => [node.offsetTop, node.offsetWidth, node.offsetHeight]))
    const before = await boxes()

    // What the numbers were made of while they changed.
    await page.evaluate(() => {
      window.rolled = []
      new MutationObserver(() => {
        const [mine, theirs] = document.querySelectorAll('.is-front .matchup-score')
        const read = (node) => ({
          text: node.innerText,
          old: [...node.querySelectorAll('.roll-digit')].map((digit) => digit.dataset.old).join(''),
          down: Boolean(node.querySelector('.is-down')),
          size: [node.offsetTop, node.offsetWidth, node.offsetHeight]
        })
        if (mine.querySelector('.roll')) window.rolled.push([read(mine), read(theirs)])
      }).observe(document.querySelector('.is-front .matchup'), { subtree: true, childList: true, characterData: true })
    })
    for (const league of data.leagues) Object.assign(league.matchup, { score: 34.9, opponentScore: 30.2 })
    data.generatedAt = '2026-11-08T19:31:00Z'
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await page.locator('.is-front .matchup-score', { hasText: '34.9' }).waitFor()
    await page.waitForFunction(() => window.rolled.length && !document.querySelector('.roll'))
    const [[mine, theirs]] = await page.evaluate(() => window.rolled)
    assert.deepEqual([mine.text, mine.old, mine.down], ['34.9', '27', false], 'only the digits that changed roll, up for more')
    assert.deepEqual([theirs.text, theirs.old, theirs.down], ['30.2', '4', true], 'and down for less')
    assert.deepEqual([mine.size, theirs.size], before, 'nothing moves aside for it')
    assert.deepEqual(await boxes(), before)
    assert.match(await text(page.locator('.is-front .matchup-side').first()), /34\.9/)
    await context.close()
  }
  assert.deepEqual(errors, [])
}
