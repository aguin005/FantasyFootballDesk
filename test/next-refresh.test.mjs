import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

// The step that starts the next refresh, read from the workflow itself, so these
// tests fail when a change there breaks it.
const workflow = fs.readFileSync(new URL('../.github/workflows/refresh.yml', import.meta.url), 'utf8')
const step = workflow.slice(workflow.indexOf('- name: Start the next refresh'))
const block = (key) => step.match(new RegExp(`^( +)${key}:.*\\n((?:\\1 .*\\n|\\n)+)`, 'm'))[2]

/** The calls the step makes to sleep and gh, with stand-ins that only report them. */
function startNext({ gameWindow, minutesAgo, newerRuns = 0 }) {
  const values = {
    'github.token': 'token',
    'github.repository': 'owner/repo',
    'github.run_id': '1',
    'needs.build.outputs.game_window': String(gameWindow),
    'needs.build.outputs.finished_at': String(Math.floor(Date.now() / 1000) - minutesAgo * 60)
  }
  const fill = (text) => text.replace(/\$\{\{ (.+?) \}\}/g, (_, name) => values[name] ?? assert.fail(`no value for ${name}`))
  const env = Object.fromEntries([...block('env').matchAll(/(\w+): (.+)/g)].map(([, name, value]) => [name, fill(value)]))
  const standIns = `
    sleep() { echo "sleep $1"; }
    gh() { if [ "$1" = run ]; then echo ${newerRuns}; else echo "gh $*"; fi; }
  `
  const result = spawnSync('bash', ['-e', '-c', standIns + fill(block('run'))], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env }
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.split('\n').filter((line) => /^(sleep|gh) /.test(line))
}

const START = 'gh workflow run refresh.yml --ref main'

test('between games without a wait timer, the job neither waits nor starts a refresh', () => {
  assert.deepEqual(startNext({ gameWindow: false, minutesAgo: 1 }), [])
})

test('between games, the next refresh starts once the timer has held the job for an hour', () => {
  assert.deepEqual(startNext({ gameWindow: false, minutesAgo: 61 }), [START])
  assert.deepEqual(startNext({ gameWindow: false, minutesAgo: 61, newerRuns: 1 }), [], 'a newer run carries on instead')
})

test('during games the next refresh starts after eight minutes, with or without a timer', () => {
  assert.deepEqual(startNext({ gameWindow: true, minutesAgo: 9 }), [START])
  const [wait, start] = startNext({ gameWindow: true, minutesAgo: 1 })
  const seconds = Number(wait.replace('sleep ', ''))
  assert.ok(seconds > 390 && seconds <= 420, wait)
  assert.equal(start, START)
})
