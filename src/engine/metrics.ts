export function calculateWpm(correct: number, elapsedMs: number): number | null {
  return elapsedMs > 0 ? correct / 5 / (elapsedMs / 60_000) : null
}

export function calculateAccuracy(correct: number, delivered: number): number | null {
  return delivered > 0 ? (correct / delivered) * 100 : null
}
