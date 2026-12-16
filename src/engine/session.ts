import { calculateAccuracy, calculateNetWpm, calculateRawWpm, calculateWpm } from './metrics.ts'
import { adaptiveScheduler, MIN_WPM } from './scheduler.ts'

export type Status = 'running' | 'paused' | 'completed' | 'stopped' | 'failed'

export interface Measurement {
  status: Status
  elapsedMs: number
  targetWpm: number
  durationMs?: number
  total: number
  scheduled: number
  scheduledWpm: number | null
  delivered: number
  correct: number
  incorrect: number
  accuracy: number | null
  wpm: number | null
  rawWpm?: number | null
  netWpm?: number | null
  effectiveTargetWpm?: number | null
  verificationSaturated?: boolean
  meanLatencyMs: number | null
  maxLatencyMs: number | null
  meanLagMs: number | null
  maxLagMs: number | null
  delayed: number
  missed: number
  behind: number
  error?: string
}

// Read only the requested window, even for very long repeating samples.
export function passageWindow(characters: readonly string[], from: number, end: number) {
  let text = ''
  for (let i = from; i < end; i++) text += characters[i % characters.length]
  return text
}

export function createSession(target: string, targetWpm = MIN_WPM, durationMs?: number) {
  const characters = Array.from(target)
  if (!characters.length) throw new Error('A typing passage is required.')
  const scheduler = adaptiveScheduler(targetWpm, durationMs)
  const total = scheduler.slots ?? characters.length
  let scheduled = 0,
    delivered = 0,
    correct = 0,
    delayed = 0
  let lag = 0,
    maxLag = 0,
    latency = 0,
    maxLatency = 0,
    batches = 0

  function pending(count: number): string {
    return passageWindow(characters, delivered, Math.min(total, delivered + count))
  }

  function dispatch(count: number, elapsedMs: number) {
    const request = pending(count)
    const end = Math.min(total, scheduled + count)
    for (; scheduled < end; scheduled++) {
      const late = Math.max(0, elapsedMs - scheduler.dueAt(scheduled))
      if (late >= scheduler.intervalMs) delayed++
      lag += late
      maxLag = Math.max(maxLag, late)
    }
    return request
  }

  function confirm(request: string, actual: string, latencyMs = 0) {
    const received = Array.from(actual)
    const expected = Array.from(request)
    batches++
    latency += latencyMs
    maxLatency = Math.max(maxLatency, latencyMs)
    for (const [i, char] of received.entries()) {
      if (expected[i] === char) correct++
      delivered++
    }
    // Never replay a partial acknowledgement. Count even unexpected extra input.
    if (received.length > expected.length) throw new Error('Unexpected extra input.')
    if (received.length !== expected.length) throw new Error('The target did not confirm all input.')
  }

  function measure(
    elapsedMs: number,
    status: Status,
    error?: string,
    extra?: { extraVerifiedChars?: number; effectiveTargetWpm?: number | null; verificationSaturated?: boolean },
  ): Measurement {
    const due = Math.min(total, scheduler.dueCount(elapsedMs))
    const active = status === 'running' || status === 'paused'
    const incorrect = Math.max(0, delivered - correct)
    const verifiedEntered = delivered + (extra?.extraVerifiedChars ?? 0)
    const wpm = calculateWpm(correct, elapsedMs)
    return {
      elapsedMs,
      status,
      targetWpm,
      durationMs,
      total,
      scheduled,
      delivered,
      correct,
      delayed,
      error,
      incorrect,
      scheduledWpm: calculateWpm(scheduled, elapsedMs),
      wpm,
      rawWpm: calculateRawWpm(verifiedEntered, elapsedMs),
      netWpm: calculateNetWpm(correct, elapsedMs, incorrect),
      effectiveTargetWpm: extra?.effectiveTargetWpm ?? targetWpm,
      verificationSaturated: extra?.verificationSaturated ?? false,
      accuracy: calculateAccuracy(correct, delivered),
      meanLatencyMs: batches ? latency / batches : null,
      maxLatencyMs: batches ? maxLatency : null,
      meanLagMs: scheduled ? lag / scheduled : null,
      maxLagMs: scheduled ? maxLag : null,
      missed: active ? 0 : Math.max(0, due - delivered),
      behind: active ? Math.max(0, due - delivered) : 0,
    }
  }

  return {
    scheduler,
    total,
    pending,
    dispatch,
    confirm,
    measure,
    get sent() {
      return scheduled
    },
  }
}
