import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/analytics/summary.ts'
import type { Result } from '../src/types/app.ts'

const base: Result = {
  mode: 'native',
  status: 'completed',
  targetWpm: 30,
  scheduled: 100,
  scheduledWpm: 20,
  total: 100,
  incorrect: 0,
  meanLatencyMs: 0,
  maxLatencyMs: 0,
  meanLagMs: 0,
  maxLagMs: 0,
  delayed: 0,
  missed: 0,
  behind: 0,
  finishedAt: 1,
  elapsedMs: 60_000,
  delivered: 100,
  correct: 100,
  accuracy: 100,
  wpm: 20,
}

test('performance only includes completed sessions for the selected mode', () => {
  const data: Result[] = [base, { ...base, status: 'failed' }, { ...base, status: 'stopped' }]
  assert.equal(summarize(data, 'native').sessions.length, 1)
  const empty = summarize(data, 'external')
  assert.equal(empty.sessions.length, 0)
  assert.equal(empty.accuracy, null)
  assert.equal(empty.wpm, null)
  assert.equal(empty.best, null)
})

test('averages are weighted by time and delivered characters', () => {
  const other = {
    ...base,
    elapsedMs: 30_000,
    delivered: 150,
    correct: 125,
    wpm: 50,
    accuracy: (125 / 150) * 100,
  }
  const stats = summarize([base, other], 'native')
  assert.equal(stats.wpm, 30)
  assert.equal(stats.accuracy, 90)
  assert.equal(stats.best, 50)
})

test('paused, running, failed and stopped runs cannot change a completed result', () => {
  const incomplete = (['paused', 'running', 'failed', 'stopped'] as const).map((status) => ({
    ...base,
    status,
    delivered: 1,
    correct: 0,
    accuracy: 0,
    wpm: 0,
  }))
  assert.deepEqual(summarize([base, ...incomplete], 'native'), summarize([base], 'native'))
})
