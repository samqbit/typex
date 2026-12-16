import { calculateAccuracy, calculateNetWpm, calculateRawWpm, calculateWpm } from '../engine/metrics.ts'
import type { Mode, Result } from '../types/app.ts'

export function summarize(history: Result[], mode: Mode) {
  const sessions = history.filter((item) => item.mode === mode && item.status === 'completed')
  if (mode === 'human') {
    let finalCorrect = 0,
      finalDenominator = 0,
      rawCorrect = 0,
      rawDenominator = 0,
      delivered = 0,
      verifiedEnteredChars = 0,
      elapsed = 0,
      grossTypingMs = 0,
      grossWeightedChars = 0,
      correctionOverheadMs = 0,
      errorsIntroduced = 0,
      accidentalMismatches = 0,
      errorsCorrected = 0,
      uncorrectedErrors = 0,
      burstCount = 0,
      shortPauseCount = 0,
      longPauseCount = 0
    for (const item of sessions) {
      delivered += item.delivered
      elapsed += item.elapsedMs
      if (item.human) {
        finalCorrect += item.human.finalCorrect
        finalDenominator += item.human.finalDenominator
        rawCorrect += item.human.rawCorrect
        rawDenominator += item.human.rawDenominator
        verifiedEnteredChars += item.human.verifiedEnteredChars ?? item.human.verifiedChars
        grossTypingMs += item.human.grossTypingMs ?? 0
        correctionOverheadMs += item.human.correctionOverheadMs ?? 0
        if (item.human.grossWpm != null && (item.human.grossTypingMs ?? 0) > 0) {
          grossWeightedChars += item.human.grossWpm * 5 * (item.human.grossTypingMs / 60_000)
        }
        errorsIntroduced += item.human.errorsIntroduced
        accidentalMismatches += item.human.accidentalMismatches ?? 0
        errorsCorrected += item.human.errorsCorrected
        uncorrectedErrors += item.human.uncorrectedErrors
        burstCount += item.human.burstCount ?? 0
        shortPauseCount += item.human.shortPauseCount ?? 0
        longPauseCount += item.human.longPauseCount ?? 0
      } else {
        finalCorrect += item.correct
        finalDenominator += Math.max(item.total, item.delivered)
        verifiedEnteredChars += item.delivered
      }
    }
    const uncorrectedFinalErrors = Math.max(0, finalDenominator - finalCorrect)
    const netWpm = calculateNetWpm(finalCorrect, elapsed, uncorrectedFinalErrors)
    return {
      sessions,
      delivered,
      verifiedEnteredChars,
      wpm: calculateWpm(finalCorrect, elapsed),
      netWpm,
      rawWpm: calculateRawWpm(verifiedEnteredChars, elapsed),
      grossWpm: grossTypingMs > 0 ? calculateWpm(grossWeightedChars, grossTypingMs) : null,
      grossTypingMs,
      correctionOverheadMs,
      correctionOverheadPct: elapsed > 0 ? (correctionOverheadMs / elapsed) * 100 : null,
      accuracy: calculateAccuracy(finalCorrect, finalDenominator),
      rawAccuracy: calculateAccuracy(rawCorrect, rawDenominator),
      errorsIntroduced,
      accidentalMismatches,
      errorsCorrected,
      uncorrectedErrors,
      burstCount,
      shortPauseCount,
      longPauseCount,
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
  const wpm = calculateWpm(correct, elapsed)
  const netWpm = calculateNetWpm(correct, elapsed, Math.max(0, delivered - correct))
  return {
    sessions,
    delivered,
    verifiedEnteredChars: delivered,
    wpm,
    netWpm,
    rawWpm: calculateRawWpm(delivered, elapsed),
    grossWpm: null as number | null,
    grossTypingMs: 0,
    correctionOverheadMs: 0,
    correctionOverheadPct: null as number | null,
    accuracy: calculateAccuracy(correct, delivered),
    rawAccuracy: null as number | null,
    errorsIntroduced: 0,
    accidentalMismatches: 0,
    errorsCorrected: 0,
    uncorrectedErrors: 0,
    burstCount: 0,
    shortPauseCount: 0,
    longPauseCount: 0,
    best: sessions.length ? sessions.reduce((max, item) => Math.max(max, item.wpm ?? 0), 0) : null,
  }
}
