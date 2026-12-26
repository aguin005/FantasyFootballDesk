import test, { beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The saved forecast lives under the working directory, read when the module loads.
const cwd = process.cwd()
process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'weather-test-')))
const SAVED = path.resolve('.cache/open-meteo.json')
const { addWeather, loadForecasts } = await import('../scripts/lib/weather.mjs')
process.chdir(cwd)
beforeEach(() => fs.rmSync(SAVED, { force: true }))

const HOUR = 3600e3
const kickoff = Math.floor(Date.now() / HOUR) * HOUR + 48 * HOUR
const reply = () =>
  new Response(JSON.stringify({ hourly: { time: [kickoff / 1000], temperature_2m: [41] } }))

/** Settles after ms, or fails once the request is given up on, like fetch does. */
const after = (ms, signal, settle) =>
  new Promise((resolve, reject) => {
    if (ms != null) setTimeout(() => (settle ? resolve(settle()) : reject(new TypeError('fetch failed'))), ms)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
const healthy = (signal) => after(200, signal, reply)
// Node gives up on a connection after ten seconds.
const unreachable = (signal) => after(10_000, signal)
const stalled = (signal) => after(null, signal)
const stalledHalfway = async (signal) =>
  new Response(
    new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{'))
        signal.addEventListener('abort', () => stream.error(signal.reason))
      }
    })
  )

/** loadForecasts against a host that answers each try in turn, with the clock run by hand. */
async function run(...tries) {
  const schedule = new Map([['GB', { home: true, opponent: 'CHI', kickoffISO: new Date(kickoff).toISOString() }]])
  let calls = 0
  mock.timers.enable({ apis: ['setTimeout'] })
  mock.method(globalThis, 'fetch', (url, { signal }) => tries[Math.min(calls++, tries.length - 1)](signal))
  mock.method(AbortSignal, 'timeout', (ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
    return controller.signal
  })
  // The clock runs on while a file is read or written, so a slow disk would count as
  // waiting on the host. Done at once, they take none of its time.
  for (const name of ['stat', 'readFile', 'mkdir', 'writeFile']) mock.method(fs.promises, name, async (...args) => fs[`${name}Sync`](...args))
  try {
    let done = false
    const result = loadForecasts([schedule]).finally(() => { done = true })
    let waited = 0
    for (; !done && waited < 90_000; waited += 100) {
      // Real turns of the loop, for the file reads and promises in between.
      for (let turn = 0; turn < 5 && !done; turn++) {
        await fs.promises.stat('.')
        await new Promise((resolve) => setImmediate(resolve))
      }
      if (!done) mock.timers.tick(100)
    }
    return { temp: addWeather(schedule, await result).get('GB').weather.temp, calls, waited }
  } finally {
    mock.timers.reset()
    mock.restoreAll()
  }
}

test('a healthy weather host is asked once', async () => {
  const { temp, calls, waited } = await run(healthy)
  assert.deepEqual([temp, calls], [41, 1])
  assert.ok(waited <= 1000, `${waited} ms`)
})

test('a slow weather host still gets its answer in', async () => {
  const { temp, calls } = await run((signal) => after(3500, signal, reply))
  assert.deepEqual([temp, calls], [41, 1])
})

test('a weather host that connects on the second try costs four seconds, not ten', async () => {
  const { temp, calls, waited } = await run(unreachable, healthy)
  assert.deepEqual([temp, calls], [41, 2])
  assert.ok(waited < 6000, `${waited} ms`)
})

for (const [name, host] of Object.entries({ unreachable, stalled, 'stalled halfway through its answer': stalledHalfway })) {
  test(`a weather host that is ${name} holds the run for nine seconds at most`, async () => {
    const { temp, calls, waited } = await run(host)
    assert.deepEqual([temp, calls], [undefined, 2])
    assert.ok(waited <= 9500, `${waited} ms`)
  })
}

test('the saved forecast stands in once the weather host runs out of time', async () => {
  await run(healthy)
  const earlier = new Date(Date.now() - 5 * HOUR)
  fs.utimesSync(SAVED, earlier, earlier)
  const { temp, calls, waited } = await run(stalled)
  assert.deepEqual([temp, calls], [41, 2])
  assert.ok(waited <= 9500, `${waited} ms`)
})
