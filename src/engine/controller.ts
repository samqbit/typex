import type { InputAdapter } from './adapter.ts'
import { createSession, type Measurement } from './session.ts'

export interface TypingController {
  pause(): void
  resume(): void
  stop(): void
}

export interface Clock {
  now(): number
  schedule(callback: () => void, ms: number): () => void
}

const browserClock: Clock = {
  now: () => performance.now(),
  schedule(callback, ms) {
    const id = setTimeout(callback, Math.max(1, Math.ceil(ms)))
    return () => clearTimeout(id)
  },
}

export function startTyping(
  target: string,
  wpm: number,
  adapter: InputAdapter,
  onUpdate: (state: Measurement) => void,
  clock: Clock = browserClock,
  durationMs?: number,
): TypingController {
  const session = createSession(target, wpm, durationMs)
  const { scheduler } = session
  const abort = new AbortController()
  let origin = clock.now()
  let pausedAt: number | null = null
  let pauseRequested = false
  let writing = false
  let generation = 0
  let cancel: (() => void) | undefined
  const elapsed = () => (pausedAt ?? clock.now()) - origin

  function invalidate() {
    generation++
    cancel?.()
    cancel = undefined
  }

  function finish(status: 'completed' | 'failed' | 'stopped', error?: string) {
    if (abort.signal.aborted) return
    const result = session.measure(elapsed(), status, error)
    invalidate()
    abort.abort()
    onUpdate(result)
  }

  function deadlineReached() {
    if (durationMs === undefined || elapsed() < durationMs) return false
    if (session.sent < session.total) finish('failed', 'Time expired before all input could be sent.')
    else finish('completed')
    return true
  }

  function pause() {
    if (abort.signal.aborted || pausedAt !== null) return
    // Drain the single outstanding write before freezing the active clock.
    if (writing) {
      pauseRequested = true
      return
    }
    if (deadlineReached()) return
    invalidate()
    pausedAt = clock.now()
    onUpdate(session.measure(elapsed(), 'paused'))
  }

  function resume() {
    pauseRequested = false
    if (abort.signal.aborted || pausedAt === null) return
    origin += clock.now() - pausedAt
    pausedAt = null
    void tick()
  }

  // Bound asynchronous confirmations by the same active deadline. A stalled
  // adapter cannot turn an expired timed sample into a completed one.
  function watchDeadline() {
    if (durationMs === undefined || abort.signal.aborted) return
    const remaining = durationMs - elapsed()
    if (remaining <= 0) return finish('failed', 'Time expired while waiting for confirmation.')
    const token = ++generation
    cancel = clock.schedule(
      () => {
        if (token === generation) watchDeadline()
      },
      Math.min(remaining, 2_147_483_647),
    )
  }

  async function tick() {
    if (abort.signal.aborted || pausedAt !== null || writing || deadlineReached()) return
    const now = elapsed()
    const { count } = scheduler.next(now, session.sent)
    if (count > 0) {
      const request = session.dispatch(count, now)
      writing = true
      const before = clock.now()
      try {
        const result = adapter.deliver(request, abort.signal)
        if (typeof result !== 'string') watchDeadline()
        const actual = typeof result === 'string' ? result : await result
        if (abort.signal.aborted) return
        if (typeof result !== 'string') invalidate()
        session.confirm(request, actual, clock.now() - before)
      } catch (error) {
        return finish('failed', error instanceof Error ? error.message : 'Delivery failed.')
      } finally {
        writing = false
      }
      if (durationMs === undefined && session.sent === session.total) return finish('completed')
      if (durationMs !== undefined && elapsed() > durationMs) {
        return finish('failed', 'Input was confirmed after the time limit.')
      }
      if (pauseRequested) return pause()
    }
    if (deadlineReached()) return
    const token = ++generation
    onUpdate(session.measure(elapsed(), 'running'))
    if (token !== generation) return
    const { delayMs } = scheduler.next(elapsed(), session.sent)
    cancel = clock.schedule(
      () => {
        if (token !== generation) return
        generation++
        return tick()
      },
      Math.min(100, delayMs),
    )
  }

  void tick()
  return { pause, resume, stop: () => finish('stopped') }
}
