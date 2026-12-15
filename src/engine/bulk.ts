export const DEFAULT_CHUNK_SIZE = 65_536

export type BulkStrategy = 'single' | 'chunked'
export type BulkStatus = 'running' | 'paused' | 'completed' | 'stopped' | 'failed'

export interface BulkChunkResult {
  confirmedChars: number
  insertionMs: number
}

export interface BulkSingleResult {
  confirmedChars: number
  insertionMs: number
  verificationMs: number
}

export interface BulkVerifyResult {
  verifiedChars: number
  verificationMs: number
}

export interface BulkDriver {
  insertSingle(text: string, signal: AbortSignal): Promise<BulkSingleResult>
  insertChunk(text: string, signal: AbortSignal): Promise<BulkChunkResult>
  verifyDocument(signal: AbortSignal): Promise<BulkVerifyResult>
}

export interface BulkMeasurement {
  strategy: BulkStrategy
  status: BulkStatus
  totalChars: number
  insertedChars: number
  verifiedChars: number
  chunksTotal: number
  chunksDone: number
  chunkSize: number
  insertionMs: number
  verificationMs: number
  elapsedMs: number
  insertionCps: number | null
  insertionWpm: number | null
  verifiedCps: number | null
  verifiedWpm: number | null
  verified: boolean
  error?: string
}

export interface BulkController {
  pause(): void
  resume(): void
  stop(): void
}

export interface BulkOptions {
  chunkSize?: number
  now?: () => number
  yieldTick?: () => Promise<void>
}

export function calculateBulkCps(verifiedChars: number, elapsedMs: number): number | null {
  return verifiedChars > 0 && elapsedMs > 0 ? verifiedChars / (elapsedMs / 1000) : null
}

export function calculateBulkWpm(verifiedChars: number, elapsedMs: number): number | null {
  return verifiedChars > 0 && elapsedMs > 0 ? (verifiedChars / 5 / (elapsedMs / 1000)) * 60 : null
}

export function startBulkInsertion(
  target: string,
  strategy: BulkStrategy,
  driver: BulkDriver,
  onUpdate: (state: BulkMeasurement) => void,
  options: BulkOptions = {},
): BulkController {
  const scalars = Array.from(target)
  if (!scalars.length) throw new Error('A non-empty passage is required.')

  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RangeError('Chunk size must be a positive integer.')
  }

  const now = options.now ?? (() => performance.now())
  const yieldTick = options.yieldTick ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

  const abort = new AbortController()
  const chunksTotal = strategy === 'single' ? 1 : Math.ceil(scalars.length / chunkSize)
  const origin = now()
  let pausedAt: number | null = null
  let pausedTotal = 0
  let pauseRequested = false
  let resumeWaiter: (() => void) | null = null
  let terminal = false

  let insertedChars = 0
  let verifiedChars = 0
  let chunksDone = 0
  let insertionMs = 0
  let verificationMs = 0

  const activeElapsed = () => Math.max(0, (pausedAt ?? now()) - origin - pausedTotal)

  function snapshot(status: BulkStatus, error?: string): BulkMeasurement {
    const elapsedMs = activeElapsed()
    const verified = status === 'completed' && verifiedChars === scalars.length
    const finalInsertionMs = insertionMs
    const finalVerificationMs = verificationMs
    return {
      strategy,
      status,
      totalChars: scalars.length,
      insertedChars,
      verifiedChars: verified ? verifiedChars : 0,
      chunksTotal,
      chunksDone,
      chunkSize: strategy === 'single' ? scalars.length : chunkSize,
      insertionMs: finalInsertionMs,
      verificationMs: finalVerificationMs,
      elapsedMs,
      insertionCps: verified ? calculateBulkCps(verifiedChars, finalInsertionMs) : null,
      insertionWpm: verified ? calculateBulkWpm(verifiedChars, finalInsertionMs) : null,
      verifiedCps: verified ? calculateBulkCps(verifiedChars, elapsedMs) : null,
      verifiedWpm: verified ? calculateBulkWpm(verifiedChars, elapsedMs) : null,
      verified,
      error,
    }
  }

  function finish(status: 'completed' | 'stopped' | 'failed', error?: string) {
    if (terminal) return
    terminal = true
    if (status !== 'completed') {
      verifiedChars = 0
      abort.abort()
    }
    if (resumeWaiter) {
      const wake = resumeWaiter
      resumeWaiter = null
      wake()
    }
    onUpdate(snapshot(status, error))
  }

  async function waitIfPaused(): Promise<boolean> {
    if (!pauseRequested || terminal || abort.signal.aborted) return !terminal && !abort.signal.aborted
    pauseRequested = false
    pausedAt = now()
    onUpdate(snapshot('paused'))
    await new Promise<void>((resolve) => {
      resumeWaiter = resolve
    })
    if (terminal || abort.signal.aborted) return false
    if (pausedAt !== null) {
      pausedTotal += Math.max(0, now() - pausedAt)
      pausedAt = null
    }
    onUpdate(snapshot('running'))
    return true
  }

  async function run() {
    onUpdate(snapshot('running'))
    try {
      if (strategy === 'single') {
        const res = await driver.insertSingle(target, abort.signal)
        if (terminal || abort.signal.aborted) return
        if (res.confirmedChars !== scalars.length) {
          throw new Error(
            `Exact verification failed: expected ${scalars.length} characters, confirmed ${res.confirmedChars}.`,
          )
        }
        insertedChars = res.confirmedChars
        verifiedChars = res.confirmedChars
        chunksDone = 1
        insertionMs = res.insertionMs
        verificationMs = res.verificationMs
        finish('completed')
        return
      }

      for (let idx = 0; idx < chunksTotal; idx++) {
        if (!(await waitIfPaused())) return
        const start = idx * chunkSize
        const end = Math.min(scalars.length, start + chunkSize)
        const chunk = scalars.slice(start, end).join('')
        const expectedCount = end - start

        const res = await driver.insertChunk(chunk, abort.signal)
        if (terminal || abort.signal.aborted) return
        if (res.confirmedChars !== expectedCount) {
          throw new Error(
            `Chunk ${idx + 1}/${chunksTotal} mismatch: expected ${expectedCount} characters, confirmed ${res.confirmedChars}.`,
          )
        }
        insertedChars += res.confirmedChars
        insertionMs += res.insertionMs
        chunksDone = idx + 1
        onUpdate(snapshot('running'))

        if (idx + 1 < chunksTotal) {
          await yieldTick()
          if (terminal || abort.signal.aborted) return
        }
      }

      if (!(await waitIfPaused())) return
      const verification = await driver.verifyDocument(abort.signal)
      if (terminal || abort.signal.aborted) return
      if (verification.verifiedChars !== scalars.length) {
        throw new Error(
          `Final document verification failed: expected ${scalars.length} characters, verified ${verification.verifiedChars}.`,
        )
      }
      verifiedChars = verification.verifiedChars
      verificationMs = verification.verificationMs
      finish('completed')
    } catch (cause) {
      if (terminal || abort.signal.aborted) return
      finish('failed', cause instanceof Error ? cause.message : 'Bulk insertion failed.')
    }
  }

  void run()

  return {
    pause() {
      if (terminal || pausedAt !== null || strategy === 'single') return
      pauseRequested = true
    },
    resume() {
      pauseRequested = false
      if (terminal || pausedAt === null || !resumeWaiter) return
      const wake = resumeWaiter
      resumeWaiter = null
      wake()
    },
    stop() {
      finish('stopped')
    },
  }
}
