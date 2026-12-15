export const MIN_WPM = 20

export function validSpeed(value: number) {
  return Number.isFinite(value) && value >= MIN_WPM
}

export function timedSlots(wpm: number, durationMs: number) {
  return Math.floor((durationMs * wpm) / 12_000)
}

export interface TypingScheduler {
  intervalMs: number
  slots: number | null
  dueAt(index: number): number
  dueCount(elapsedMs: number): number
  next(elapsedMs: number, sent: number): { count: number; delayMs: number }
}

// Fixed-text runs wait one interval before character one. For a timed window,
// center each whole slot so the last write has time to finish before cutoff.
export function adaptiveScheduler(wpm: number, durationMs?: number): TypingScheduler {
  if (!validSpeed(wpm)) throw new RangeError('Speed must be at least 20 WPM.')
  const intervalMs = 12_000 / wpm
  const slots = durationMs === undefined ? null : timedSlots(wpm, durationMs)
  if (slots !== null && (!Number.isSafeInteger(slots) || slots < 1)) {
    throw new RangeError('Choose a duration and speed with a representable number of characters.')
  }
  const offset = slots === null ? 1 : 0.5
  const dueAt = (index: number) => (index + offset) * intervalMs
  function dueCount(elapsedMs: number) {
    let due = Math.floor(elapsedMs / intervalMs + (1 - offset))
    // Division can lose one ULP at a fractional boundary. Compare with the
    // absolute deadline to avoid both an early dispatch and a zero-delay loop.
    if (dueAt(due) <= elapsedMs) due++
    else if (due > 0 && dueAt(due - 1) > elapsedMs) due--
    return Math.min(slots ?? Infinity, due)
  }
  return {
    intervalMs,
    slots,
    dueAt,
    dueCount,
    next(elapsedMs, sent) {
      const due = dueCount(elapsedMs)
      const nextTime = durationMs !== undefined && sent === slots ? durationMs : dueAt(sent)
      return {
        count: Math.min(256, Math.max(0, due - sent)),
        delayMs: Math.max(0, nextTime - elapsedMs),
      }
    },
  }
}
