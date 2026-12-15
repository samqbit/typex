import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateAccuracy, calculateWpm } from '../src/engine/metrics.ts'
import { adaptiveScheduler } from '../src/engine/scheduler.ts'
import { startTyping, type Clock } from '../src/engine/controller.ts'
import { createSession, type Measurement } from '../src/engine/session.ts'
import { defaults } from '../src/settings/config.ts'

function fakeClock() {
  let time = 0
  let delay = 0
  let callback: (() => void) | undefined
  const clock: Clock = {
    now: () => time,
    schedule(fn, ms) {
      delay = ms
      callback = fn
      return () => {
        callback = undefined
      }
    },
  }
  return {
    clock,
    callback: () => callback,
    delay: () => delay,
    jump(ms: number) {
      time += ms
    },
    async advance(ms: number) {
      time += ms
      const fn = callback
      callback = undefined
      await fn?.()
    },
  }
}

test('default is adaptive at the minimum of 20 WPM, with no fixed upper limit', () => {
  assert.equal(defaults.engine, 'Adaptive')
  assert.equal(defaults.speed, 20)
  for (const invalid of [19.99, 0, -1, NaN, Infinity]) {
    assert.throws(() => adaptiveScheduler(invalid), RangeError)
  }
  assert.doesNotThrow(() => adaptiveScheduler(1_000_000))
})

test('five correct characters equal one word and unmeasured values stay absent', () => {
  assert.equal(calculateWpm(100, 60_000), 20)
  assert.equal(calculateWpm(10, 30_000), 4)
  assert.equal(calculateWpm(1, 0), null)
  assert.equal(calculateAccuracy(0, 0), null)
  assert.equal(calculateAccuracy(7, 8), 87.5)
})

test('scheduler compensates for drift without sending early or blocking indefinitely', () => {
  const scheduler = adaptiveScheduler(20)
  assert.deepEqual(scheduler.next(599, 0), { count: 0, delayMs: 1 })
  assert.equal(scheduler.next(1805, 1).count, 2)
  assert.equal(scheduler.next(1805, 3).delayMs, 595)
  assert.equal(scheduler.next(600_000, 0).count, 256)
})

test('sessions count Unicode code points and reject empty passages', () => {
  assert.throws(() => createSession(''))
  const session = createSession('a🌒b')
  assert.equal(session.pending(2), 'a🌒')
  session.confirm('a🌒', 'a🌒')
  assert.equal(session.pending(1), 'b')
})

test('controller measures actual elapsed time and incorrect delivered text', async () => {
  const { clock, advance } = fakeClock()
  const updates: Measurement[] = []
  const adapter = { deliver: (s: string) => s.replace('b', '!') }
  startTyping('abcde', 60, adapter, (update) => updates.push(update), clock)
  await advance(1200)
  const result = updates.at(-1)!
  assert.equal(result.status, 'completed')
  assert.equal(result.delivered, 5)
  assert.equal(result.correct, 4)
  assert.equal(result.wpm, 40)
  assert.equal(result.accuracy, 80)
})

test('an incomplete acknowledgement counts only confirmed input and halts', async () => {
  const { clock, advance } = fakeClock()
  const updates: Measurement[] = []
  startTyping('abcde', 60, { deliver: () => 'ab' }, (update) => updates.push(update), clock)
  await advance(1000)
  const result = updates.at(-1)!
  assert.equal(result.status, 'failed')
  assert.equal(result.delivered, 2)
  assert.equal(result.wpm, 24)
  await advance(1000)
  assert.equal(updates.at(-1), result)
})

test('adapter rejection ends the run without inventing delivery', async () => {
  const { clock, advance } = fakeClock()
  const updates: Measurement[] = []
  const adapter = {
    deliver: async () => {
      throw new Error('disconnected')
    },
  }
  startTyping('abc', 20, adapter, (update) => updates.push(update), clock)
  await advance(800)
  assert.equal(updates.at(-1)?.error, 'disconnected')
  assert.equal(updates.at(-1)?.accuracy, null)
  assert.equal(updates.at(-1)?.delivered, 0)
})

test('stop aborts in-flight delivery and ignores late acknowledgements', async () => {
  const { clock, advance } = fakeClock()
  const updates: Measurement[] = []
  let resolve!: (text: string) => void
  let signal!: AbortSignal
  const adapter = {
    deliver(_: string, abort: AbortSignal) {
      signal = abort
      return new Promise<string>((done) => {
        resolve = done
      })
    },
  }
  const run = startTyping('a', 20, adapter, (update) => updates.push(update), clock)
  const pending = advance(600)
  run.stop()
  run.stop()
  assert.ok(signal.aborted)
  resolve('a')
  await pending
  assert.deepEqual(
    updates.map((u) => u.status),
    ['running', 'stopped'],
  )
  assert.equal(updates.at(-1)?.delivered, 0)
})

test('pause freezes active time, invalidates old timers and resumes the remaining interval once', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  let output = ''
  const run = startTyping(
    'abc',
    60,
    {
      deliver: (text) => {
        output += text
        return text
      },
    },
    (state) => events.push(state),
    timer.clock,
  )
  await timer.advance(200)
  const stale = timer.callback()!
  timer.jump(70)
  run.pause()
  run.pause()
  await timer.advance(4000)
  assert.equal(events.at(-1)?.status, 'paused')
  assert.equal(events.at(-1)?.elapsedMs, 270)
  run.resume()
  run.resume()
  await stale()
  await timer.advance(129)
  assert.equal(output, 'a')
  await timer.advance(1)
  assert.equal(output, 'ab')
  const last = timer.callback()!
  await timer.advance(200)
  await last()
  run.stop()
  assert.equal(output, 'abc')
  assert.equal(events.at(-1)?.elapsedMs, 600)
  assert.equal(events.at(-1)?.wpm, 60)
  assert.equal(events.filter((e) => e.status === 'completed').length, 1)
})

test('pausing while a write is pending drains once and never resends the same text', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  const writes: string[] = []
  let accept!: (value: string) => void
  const run = startTyping(
    'ab',
    60,
    {
      deliver: (text) => {
        writes.push(text)
        return new Promise<string>((resolve) => {
          accept = resolve
        })
      },
    },
    (state) => events.push(state),
    timer.clock,
  )
  const writing = timer.advance(200)
  run.pause()
  timer.jump(10)
  accept('a')
  await writing
  assert.equal(events.at(-1)?.status, 'paused')
  assert.equal(events.at(-1)?.meanLatencyMs, 10)
  timer.jump(500)
  run.resume()
  const writing2 = timer.advance(190)
  accept('b')
  await writing2
  assert.deepEqual(writes, ['a', 'b'])
  assert.equal(events.at(-1)?.meanLatencyMs, 5)
  assert.equal(events.at(-1)?.elapsedMs, 400)
})

test('stop while paused never resumes and excludes idle time', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  const run = startTyping('abc', 60, { deliver: (s) => s }, (state) => events.push(state), timer.clock)
  await timer.advance(200)
  run.pause()
  timer.jump(500)
  run.stop()
  run.resume()
  await timer.advance(200)
  assert.equal(events.at(-1)?.status, 'stopped')
  assert.equal(events.at(-1)?.elapsedMs, 200)
  assert.equal(events.at(-1)?.delivered, 1)
})

test('delayed callback delivers a batch in order, separates lag from write latency and catches up', async () => {
  const timer = fakeClock()
  const updates: Measurement[] = []
  const writes: string[] = []
  startTyping(
    'abcdef',
    60,
    {
      deliver: (text) => {
        writes.push(text)
        timer.jump(10)
        return text
      },
    },
    (state) => updates.push(state),
    timer.clock,
  )
  await timer.advance(810)
  const first = updates.at(-1)!
  assert.equal(first.delayed, 3)
  assert.equal(first.maxLagMs, 610)
  assert.equal(first.meanLagMs, 310)
  assert.equal(first.meanLatencyMs, 10)
  assert.equal(timer.delay(), 100)
  await timer.advance(180)
  await timer.advance(190)
  assert.deepEqual(writes, ['abcd', 'e', 'f'])
  assert.equal(updates.at(-1)?.elapsedMs, 1210)
})

test('missed timed deadline never dispatches a late burst or reports completion', async () => {
  const timer = fakeClock()
  const updates: Measurement[] = []
  startTyping('abc', 60, { deliver: (s) => s }, (state) => updates.push(state), timer.clock, 1000)
  await timer.advance(110)
  await timer.advance(1000)
  const last = updates.at(-1)!
  assert.equal(last.status, 'failed')
  assert.equal(last.scheduled, 1)
  assert.equal(last.delivered, 1)
  assert.equal(last.missed, 4)
  assert.equal(last.total, 5)
  assert.equal(timer.callback(), undefined)
})

test('late readback counts actual input but cannot pass a timed benchmark', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  startTyping(
    'xy',
    20,
    {
      deliver: (s) => {
        timer.jump(750)
        return s
      },
    },
    (s) => events.push(s),
    timer.clock,
    1000,
  )
  await timer.advance(300)
  const last = events.at(-1)!
  assert.equal(last.status, 'failed')
  assert.equal(last.maxLatencyMs, 750)
  assert.equal(last.delivered, 1)
})

test('extra input is counted, rejected and never replayed', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  startTyping('ab', 60, { deliver: (s) => s + s }, (s) => events.push(s), timer.clock)
  await timer.advance(200)
  const last = events.at(-1)!
  assert.equal(last.status, 'failed')
  assert.equal(last.delivered, 2)
  assert.equal(last.incorrect, 1)
  assert.equal(last.scheduled, 1)
  assert.equal(timer.callback(), undefined)
})

test('timed samples repeat exact Unicode code points and exclude paused time', async () => {
  const timer = fakeClock()
  let output = ''
  const events: Measurement[] = []
  const run = startTyping(
    'a🌒',
    60,
    {
      deliver: (s) => {
        output += s
        return s
      },
    },
    (s) => events.push(s),
    timer.clock,
    1000,
  )
  await timer.advance(300)
  run.pause()
  timer.jump(5000)
  run.resume()
  await timer.advance(600)
  assert.equal(events.at(-1)?.status, 'running')
  await timer.advance(100)
  assert.equal(output, 'a🌒a🌒a')
  assert.equal(events.at(-1)?.elapsedMs, 1000)
  assert.equal(events.at(-1)?.status, 'completed')
})

test('scheduled and actual throughput diverge on substitutions and partial acknowledgement', async () => {
  const timer = fakeClock()
  const events: Measurement[] = []
  startTyping('abcde', 60, { deliver: () => 'abc!' }, (s) => events.push(s), timer.clock)
  await timer.advance(1000)
  const result = events.at(-1)!
  assert.equal(result.scheduledWpm, 60)
  assert.equal(result.wpm, 36)
  assert.equal(result.incorrect, 1)
  assert.equal(result.correct, 3)
  assert.equal(result.missed, 1)
  assert.equal(result.accuracy, 75)
})

for (const speed of [20, 60, 100, 300, 500, 1000, 1500, 12000]) {
  test('ideal clock drives an exact 15-second window at ' + speed + ' WPM', async () => {
    const timer = fakeClock()
    let output = ''
    let final!: Measurement
    startTyping(
      'abcde',
      speed,
      {
        deliver: (s) => {
          output += s
          return s
        },
      },
      (state) => {
        final = state
      },
      timer.clock,
      15000,
    )
    while (timer.callback()) {
      assert.ok(timer.clock.now() < 15000)
      await timer.advance(timer.delay())
    }
    assert.equal(final.status, 'completed')
    assert.equal(final.elapsedMs, 15000)
    assert.equal(final.targetWpm, speed)
    assert.equal(final.scheduledWpm, speed)
    assert.equal(final.wpm, speed)
    assert.equal(final.delayed, 0)
    assert.equal(final.missed, 0)
    assert.equal(output, 'abcde'.repeat(speed / 4))
  })
}

test('a stalled adapter times out and cannot complete after its deadline', async () => {
  const timer = fakeClock()
  const updates: Measurement[] = []
  let accept!: (s: string) => void
  const adapter = {
    deliver: () =>
      new Promise<string>((resolve) => {
        accept = resolve
      }),
  }
  startTyping('x', 20, adapter, (state) => updates.push(state), timer.clock, 1000)
  const pending = timer.advance(300)
  await timer.advance(700)
  accept('x')
  await pending
  assert.deepEqual(
    updates.map((u) => u.status),
    ['running', 'failed'],
  )
  assert.equal(updates.at(-1)?.missed, 1)
})

test('fractional intervals are never dispatched early and are due exactly at the scheduled instant', () => {
  for (const speed of [21, 37, 77, 1234]) {
    const scheduler = adaptiveScheduler(speed, 30000)
    for (let i = 0; i < scheduler.slots!; i++) {
      const instant = scheduler.dueAt(i)
      assert.equal(scheduler.next(instant - 0.00001, i).count, 0)
      assert.equal(scheduler.next(instant, i).count, 1)
    }
  }
})

test('30, 60, 120 and custom second windows finish at their exact active deadlines', async () => {
  for (const durationMs of [30000, 60000, 120000, 37000]) {
    const timer = fakeClock()
    let result!: Measurement
    startTyping(
      'abc',
      77,
      { deliver: (text) => text },
      (state) => {
        result = state
      },
      timer.clock,
      durationMs,
    )
    let callbacks = 0
    while (timer.callback()) {
      assert.ok(callbacks++ < 5000)
      await timer.advance(timer.delay())
    }
    assert.equal(result.status, 'completed')
    assert.equal(result.elapsedMs, durationMs)
    assert.equal(result.correct, Math.floor((durationMs * 77) / 12000))
    assert.ok(result.wpm! <= 77)
  }
})

test('cancelled and replayed callbacks cannot write to a new run', async () => {
  const timer = fakeClock()
  const writes: string[] = []
  const input = {
    deliver: (text: string) => {
      writes.push(text)
      return text
    },
  }
  const previous = startTyping('old', 100, input, () => {}, timer.clock)
  const oldCallback = timer.callback()!
  previous.stop()
  startTyping('new', 100, input, () => {}, timer.clock)
  timer.jump(360)
  await oldCallback()
  await timer.advance(0)
  await oldCallback()
  assert.deepEqual(writes, ['new'])
})
