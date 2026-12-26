import assert from 'node:assert/strict'
import { dashboard, sealedDashboard } from './helpers.mjs'
import { DATA, phone, savedData, until } from './host.mjs'

const PIN = '482913'
const NEW_PIN = '739105'

// Launches while the published data has not changed. A host that knows tags then
// answers 304, and the page must get the saved copy, never the empty answer. A host
// that does not must be used exactly as before.
export default async function run(browser) {
  const data = dashboard()
  const newer = { ...data, week: 10, generatedAt: '2026-11-03T16:30:00Z' }

  async function scenario(name, published, steps) {
    const device = await phone(browser, published)
    const { site, open } = device
    try {
      await steps({
        ...device,
        /** Two launches, after which the worker has saved the data, and an empty log. */
        async installed(ready) {
          await (await open(ready)).close()
          const page = await open(ready)
          await until(() => savedData(page), 'the data to be saved')
          await page.close()
          site.log.length = 0
        },
        /** What the page is handed for the data, and what the host was asked for it. */
        async ask(page, query = '') {
          site.log.length = 0
          const answer = await page.evaluate(async (url) => {
            const response = await fetch(url, { cache: 'no-store' })
            return { status: response.status, body: await response.text() }
          }, `.${DATA}?t=${Date.now()}${query}`)
          return { ...answer, host: asks(site) }
        }
      })
    } catch (error) {
      error.message = `${name}: ${error.message}`
      throw error
    } finally {
      await device.close()
    }
  }
  // Only for the data: the browser checks the worker's own file now and then too.
  const asks = (site) => site.log.filter(({ pathname }) => pathname === DATA).map(({ asked, status }) => [asked, status])
  const same = (answer, expected, what) => {
    assert.equal(answer.status, 200, what)
    assert.ok(answer.body === JSON.stringify(expected), `${what}: the whole file`)
  }

  for (const tag of ['"one"', 'W/"one"', '"one-gzip"']) {
    await scenario(`tag ${tag}`, data, async ({ site, open, installed, ask }) => {
      site.etag = tag
      await installed()
      const page = await open()
      await until(() => site.log.some(({ pathname }) => pathname === DATA), 'the launch to ask')
      assert.deepEqual(asks(site), [[tag, 304]])

      const unchanged = await ask(page)
      same(unchanged, data, 'unchanged')
      assert.deepEqual(unchanged.host, [[tag, 304]])

      site.data = newer
      site.etag = '"two"'
      const changed = await ask(page)
      same(changed, newer, 'changed')
      assert.deepEqual(changed.host, [[tag, 200]], 'in one request')
      assert.ok((await savedData(page)) === JSON.stringify(newer))
      assert.deepEqual((await ask(page)).host, [['"two"', 304]], 'the new tag was saved with it')
    })
  }

  await scenario('no tag', data, async ({ open, installed, ask }) => {
    await installed()
    const answer = await ask(await open())
    same(answer, data, 'no tag')
    assert.deepEqual(answer.host, [[undefined, 200]])
  })

  await scenario('a host that always sends the file', data, async ({ site, open, installed, ask }) => {
    // In a list, the tag goes out the same but never equals the one that comes back.
    site.etag = ['"one"']
    await installed()
    const answer = await ask(await open())
    same(answer, data, 'always sent')
    assert.deepEqual(answer.host, [['"one"', 200]], 'in one request')
  })

  for (const body of ['', '{"generatedAt":']) {
    await scenario(`an unreadable copy, ${body.length} long`, data, async ({ site, open, installed, ask }) => {
      site.etag = '"one"'
      await installed()
      const page = await open()
      await page.evaluate(
        async ([path, body]) => (await caches.open('league-desk-v1')).put(new URL(path, location.href).href, new Response(body, { headers: { etag: '"one"' } })),
        [DATA, body]
      )
      const answer = await ask(page)
      same(answer, data, 'unreadable')
      assert.deepEqual(answer.host, [['"one"', 304], [undefined, 200]], 'asks again for the whole file')
      assert.ok((await savedData(page)) === JSON.stringify(data), 'and saves it')
    })
  }

  await scenario('a copy that goes while the host is asked', data, async ({ site, open, installed, ask }) => {
    site.etag = '"one"'
    await installed()
    const page = await open()
    await until(() => site.log.some(({ pathname }) => pathname === DATA), 'the launch to ask')
    site.hold = (pathname) => pathname === DATA
    const answer = ask(page)
    await until(() => asks(site).length, 'the question')
    await page.evaluate(() => caches.delete('league-desk-v1'))
    site.hold = () => false
    same(await answer, data, 'gone')
    same(await ask(page), data, 'and the time after')
  })

  await scenario('new data under the old tag', data, async ({ site, open, installed }) => {
    site.etag = '"one"'
    await installed()
    const page = await open()
    await until(() => site.log.some(({ pathname }) => pathname === DATA), 'the launch to ask')
    site.data = newer
    // Coming back to the app reads the stamp, which says there is newer data.
    await page.waitForTimeout(300)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('Week 10').first().waitFor({ timeout: 5000 })
  })

  const locked = sealedDashboard(PIN)
  const relocked = sealedDashboard(NEW_PIN)
  await scenario('a new PIN', locked.data, async ({ site, open, installed }) => {
    const type = async (page, pin) => {
      for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click()
      await page.locator('.large-title').waitFor()
    }
    site.stamp = locked.stamp.generatedAt
    site.etag = '"one"'
    await installed('.pin')
    await type(await open('.pin'), PIN)
    site.data = relocked.data
    site.etag = '"two"'
    const page = await open(null)
    await page.locator('.pin').waitFor()
    await type(page, NEW_PIN)
    site.log.length = 0
    const next = await open()
    await until(() => site.log.some(({ pathname, status }) => pathname === DATA && status === 304), 'a 304')
    await next.waitForTimeout(300)
    assert.equal(await next.locator('.pin').count(), 0, 'the new PIN is remembered')
  })
}
