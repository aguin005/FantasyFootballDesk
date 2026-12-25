// Browser tests: the built app in headless Chromium against the mocked refresh's
// data. npm run test:browser builds first. Pass part of a file name to run only
// the suites that match, and set SHOTS to a folder to keep screenshots. The
// suites run side by side, each in browser contexts of its own.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { playwright, serve } from './helpers.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const only = process.argv.slice(2)
const suites = fs
  .readdirSync(here)
  .filter((file) => file.endsWith('.browser.mjs'))
  .filter((file) => only.length === 0 || only.some((part) => file.includes(part)))
  .sort()

const stop = await serve()
const browser = await playwright().chromium.launch()
const passed = await Promise.all(
  suites.map(async (file) => {
    const started = Date.now()
    try {
      const { default: run } = await import(pathToFileURL(path.join(here, file)).href)
      await run(browser)
      console.log(`✔ ${file} (${Date.now() - started} ms)`)
      return true
    } catch (error) {
      console.log(`✖ ${file}\n${error.stack}`)
      return false
    }
  })
)
const failed = passed.filter((ok) => !ok).length
await browser.close()
stop()
console.log(`${suites.length - failed} of ${suites.length} suites passed`)
process.exit(failed ? 1 : 0)
