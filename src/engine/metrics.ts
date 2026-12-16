export function calculateWpm(correct: number, elapsedMs: number): number | null {
  return elapsedMs > 0 ? correct / 5 / (elapsedMs / 60_000) : null
}

/**
 * Raw WPM: gross verified character-entry activity (all confirmed forward characters entered,
 * including intentional wrong characters prior to Backspace, retyped characters after Backspace,
 * and confirmed native recovery entries; never counting Backspace or unverified dispatch attempts)
 * divided by 5, per elapsed typing minute.
 */
export function calculateRawWpm(verifiedEnteredChars: number, elapsedMs: number): number | null {
  return verifiedEnteredChars > 0 && elapsedMs > 0
    ? verifiedEnteredChars / 5 / (elapsedMs / 60_000)
    : null
}

/**
 * Net WPM: correctly accepted final characters (from final-document alignment, never reusing
 * the Raw WPM entry counter) penalized by 1 word (5 characters) per remaining uncorrected final
 * edit-distance error, clamped to >= 0, per elapsed typing minute.
 */
export function calculateNetWpm(
  acceptedCorrectChars: number,
  elapsedMs: number,
  uncorrectedErrors = 0,
): number | null {
  if (acceptedCorrectChars <= 0 || elapsedMs <= 0) return null
  const netWords = Math.max(0, acceptedCorrectChars / 5 - Math.max(0, uncorrectedErrors))
  return netWords / (elapsedMs / 60_000)
}

export function calculateAccuracy(correct: number, delivered: number): number | null {
  return delivered > 0 ? (correct / delivered) * 100 : null
}
