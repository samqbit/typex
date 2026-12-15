import { calculateAccuracy, calculateWpm } from '../engine/metrics.ts'
import type { Mode, Result } from '../types/app.ts'

export function summarize(history: Result[], mode: Mode) {
  const sessions = history.filter((item) => item.mode === mode && item.status === 'completed')
  if (mode === 'human') {
    let finalCorrect = 0,
      finalDenominator = 0,
      rawCorrect = 0,
      rawDenominator = 0,
      delivered = 0,
      elapsed = 0,
      grossTypingMs = 0,
      grossWeightedChars = 0,
      correctionOverheadMs = 0,
      errorsIntroduced = 0,
      errorsCorrected = 0,
      uncorrectedErrors = 0
    for (const item of sessions) {
      delivered += item.delivered
      elapsed += item.elapsedMs
      if (item.human) {
        finalCorrect += item.human.finalCorrect
        finalDenominator += item.human.finalDenominator
        rawCorrect += item.human.rawCorrect
        rawDenominator += item.human.rawDenominator
        grossTypingMs += item.human.grossTypingMs ?? 0
        correctionOverheadMs += item.human.correctionOverheadMs ?? 0
        if (item.human.grossWpm != null && (item.human.grossTypingMs ?? 0) > 0) {
          grossWeightedChars += item.human.grossWpm * 5 * (item.human.grossTypingMs / 60_000)
        }
        errorsIntroduced += item.human.errorsIntroduced
        errorsCorrected += item.human.errorsCorrected
        uncorrectedErrors += item.human.uncorrectedErrors
      } else {
        finalCorrect += item.correct
        finalDenominator += Math.max(item.total, item.delivered)
      }
    }
    return {
      sessions,
      delivered,
      wpm: calculateWpm(finalCorrect, elapsed),
      grossWpm: grossTypingMs > 0 ? calculateWpm(grossWeightedChars, grossTypingMs) : null,
      grossTypingMs,
      correctionOverheadMs,
      correctionOverheadPct: elapsed > 0 ? (correctionOverheadMs / elapsed) * 100 : null,
      accuracy: calculateAccuracy(finalCorrect, finalDenominator),
      rawAccuracy: calculateAccuracy(rawCorrect, rawDenominator),
      errorsIntroduced,
      errorsCorrected,
      uncorrectedErrors,
      best: sessions.length ? sessions.reduce((max, item) => Math.max(max, item.wpm ?? 0), 0) : null,
    }
  }

  let correct = 0,
    delivered = 0,
    elapsed = 0
  for (const item of sessions) {
    correct += item.correct
    delivered += item.delivered
    elapsed += item.elapsedMs
  }
  return {
    sessions,
    delivered,
    wpm: calculateWpm(correct, elapsed),
    grossWpm: null as number | null,
    grossTypingMs: 0,
    correctionOverheadMs: 0,
    correctionOverheadPct: null as number | null,
    accuracy: calculateAccuracy(correct, delivered),
    rawAccuracy: null as number | null,
    errorsIntroduced: 0,
    errorsCorrected: 0,
    uncorrectedErrors: 0,
    best: sessions.length ? sessions.reduce((max, item) => Math.max(max, item.wpm ?? 0), 0) : null,
  }
}
