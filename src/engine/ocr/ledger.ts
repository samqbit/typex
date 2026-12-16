import type {
  LedgerSegment,
  LedgerState,
  NoveltyBatch,
  NoveltyClassification,
} from './types.ts'

export interface EnqueueCandidate {
  text: string
  observationIds: string[]
  confidence: number
  readingOrderPosition: number
  detectedAtMs: number
  classification: NoveltyClassification
  reason?: string
}

export class DeliveryLedger {
  private segments: LedgerSegment[] = []
  private nextId = 1
  private seenKeys = new Set<string>()
  private totalCharsDetected = 0
  private totalCharsNew = 0
  private totalDuplicatesPrevented = 0

  recordBatch(batch: NoveltyBatch): { enqueued: LedgerSegment[]; held: LedgerSegment[] } {
    this.totalCharsDetected += batch.charsDetected
    this.totalCharsNew += batch.charsNew
    this.totalDuplicatesPrevented += batch.duplicatesPrevented

    const enqueued: LedgerSegment[] = []
    const held: LedgerSegment[] = []

    for (const seg of batch.newSegments) {
      const added = this.enqueue({
        text: seg.text,
        observationIds: seg.observationIds,
        confidence: seg.confidence,
        readingOrderPosition: seg.readingOrderPosition,
        detectedAtMs: seg.detectedAtMs,
        classification: seg.classification,
      })
      if (added) enqueued.push(added)
    }

    for (const h of batch.heldSegments) {
      const heldSeg = this.recordHeld({
        text: h.text,
        observationIds: h.observationIds,
        confidence: h.confidence,
        readingOrderPosition: h.readingOrderPosition,
        detectedAtMs: h.detectedAtMs,
        classification: h.classification,
        reason: h.reason,
      })
      if (heldSeg) held.push(heldSeg)
    }

    return { enqueued, held }
  }

  enqueue(candidate: EnqueueCandidate): LedgerSegment | null {
    if (!candidate.text) return null
    const expectedChars = Array.from(candidate.text).length
    const obsKey = `${candidate.observationIds.join(',')}|${candidate.readingOrderPosition}|${candidate.text}`
    if (this.seenKeys.has(obsKey)) {
      this.totalDuplicatesPrevented++
      return null
    }
    this.seenKeys.add(obsKey)

    const now = candidate.detectedAtMs || Date.now()
    const segment: LedgerSegment = {
      id: `seg-${this.nextId++}`,
      observationIds: [...candidate.observationIds],
      rawText: candidate.text,
      normalizedContent: candidate.text.trim(),
      readingOrderPosition: candidate.readingOrderPosition,
      detectedAtMs: candidate.detectedAtMs,
      queuedAtMs: now,
      expectedChars,
      verifiedChars: 0,
      state: 'QUEUED',
      classification: candidate.classification,
      confidence: candidate.confidence,
      reason: candidate.reason,
    }
    this.segments.push(segment)
    return { ...segment }
  }

  recordHeld(candidate: EnqueueCandidate): LedgerSegment | null {
    if (!candidate.text) return null
    const holdKey = `HELD|${candidate.observationIds.join(',')}|${candidate.text}`
    if (this.seenKeys.has(holdKey)) return null
    // Avoid creating duplicate consecutive UNCERTAIN cards for identical held text across frames
    const alreadyPendingHeld = this.segments.some(
      (s) => s.state === 'UNCERTAIN' && s.rawText === candidate.text,
    )
    if (alreadyPendingHeld) return null
    this.seenKeys.add(holdKey)

    const segment: LedgerSegment = {
      id: `seg-${this.nextId++}`,
      observationIds: [...candidate.observationIds],
      rawText: candidate.text,
      normalizedContent: candidate.text.trim(),
      readingOrderPosition: candidate.readingOrderPosition,
      detectedAtMs: candidate.detectedAtMs,
      expectedChars: Array.from(candidate.text).length,
      verifiedChars: 0,
      state: 'UNCERTAIN',
      classification: candidate.classification,
      confidence: candidate.confidence,
      reason: candidate.reason ?? 'Held for manual review.',
    }
    this.segments.push(segment)
    return { ...segment }
  }

  nextQueued(): LedgerSegment | null {
    const found = this.segments.find((s) => s.state === 'QUEUED')
    return found ? { ...found } : null
  }

  hasUncertainBlocking(): boolean {
    return this.segments.some((s) => s.state === 'DELIVERING')
  }

  markDelivering(id: string, atMs = Date.now()): LedgerSegment {
    const seg = this.requireSegment(id)
    if (seg.state !== 'QUEUED') {
      throw new Error(`Cannot transition ${id} from ${seg.state} to DELIVERING.`)
    }
    seg.state = 'DELIVERING'
    seg.deliveredAtMs = atMs
    return { ...seg }
  }

  requeueUnstarted(id: string, reason = 'Stopped before typing began.'): LedgerSegment {
    const seg = this.requireSegment(id)
    if (seg.state !== 'DELIVERING') {
      throw new Error(`Cannot requeue ${id} from state ${seg.state}.`)
    }
    seg.state = 'QUEUED'
    seg.deliveredAtMs = undefined
    seg.reason = reason
    return { ...seg }
  }

  markVerified(id: string, verifiedChars?: number, atMs = Date.now()): LedgerSegment {
    const seg = this.requireSegment(id)
    if (seg.state !== 'DELIVERING' && seg.state !== 'UNCERTAIN') {
      throw new Error(`Cannot mark ${id} verified from state ${seg.state}.`)
    }
    const chars = verifiedChars ?? seg.expectedChars
    if (chars !== seg.expectedChars) {
      return this.markPartialFailure(
        id,
        chars,
        'Verified character count did not match full segment.',
        true,
      )
    }
    seg.verifiedChars = chars
    seg.verifiedAtMs = atMs
    seg.state = 'VERIFIED'
    return { ...seg }
  }

  /**
   * Records a partial or unconfirmed delivery failure safely without auto-retrying:
   * - If `confirmedChars > 0 && confirmedChars < expectedChars`, splits out a `VERIFIED` prefix
   *   and marks only the unconfirmed suffix `UNCERTAIN` so verified characters can never be retyped.
   * - If `confirmedChars === 0`, marks `UNCERTAIN` when target state is ambiguous (`uncertain=true`),
   *   or `FAILED` when no text reached the target before abort/focus loss.
   */
  markPartialFailure(
    id: string,
    confirmedChars: number,
    reason: string,
    uncertain = true,
  ): LedgerSegment {
    const seg = this.requireSegment(id)
    const scalars = Array.from(seg.rawText)
    const bounded = Math.max(0, Math.min(scalars.length, confirmedChars))

    if (bounded === scalars.length && bounded > 0) {
      seg.verifiedChars = bounded
      seg.verifiedAtMs = Date.now()
      seg.state = 'VERIFIED'
      seg.reason = undefined
      return { ...seg }
    }

    if (bounded > 0) {
      // Split confirmed prefix into a verified segment and keep unconfirmed remainder held.
      const confirmedSlice = scalars.slice(0, bounded).join('')
      const remainingSlice = scalars.slice(bounded).join('')
      const idx = this.segments.indexOf(seg)

      seg.rawText = confirmedSlice
      seg.normalizedContent = confirmedSlice.trim()
      seg.expectedChars = bounded
      seg.verifiedChars = bounded
      seg.verifiedAtMs = Date.now()
      seg.state = 'VERIFIED'
      seg.reason = undefined

      const remainder: LedgerSegment = {
        id: `seg-${this.nextId++}`,
        observationIds: [...seg.observationIds],
        rawText: remainingSlice,
        normalizedContent: remainingSlice.trim(),
        readingOrderPosition: seg.readingOrderPosition,
        detectedAtMs: seg.detectedAtMs,
        queuedAtMs: seg.queuedAtMs,
        expectedChars: scalars.length - bounded,
        verifiedChars: 0,
        state: 'UNCERTAIN',
        classification: seg.classification,
        confidence: seg.confidence,
        reason: `Partial delivery confirmed ${bounded}/${scalars.length} chars. ${reason}`,
      }
      this.segments.splice(idx + 1, 0, remainder)
      return { ...remainder }
    }

    seg.state = uncertain ? 'UNCERTAIN' : 'FAILED'
    seg.reason = reason
    return { ...seg }
  }

  /**
   * Explicit user reconciliation for UNCERTAIN or FAILED segments:
   * - 'requeue': user verified document and explicitly authorizes retrying this remaining text
   * - 'mark_verified': user confirms the text is already in the editor
   * - 'dismiss': user skips/discards the segment without typing it
   */
  reconcile(id: string, action: 'requeue' | 'mark_verified' | 'dismiss'): LedgerSegment {
    const seg = this.requireSegment(id)
    if (seg.state !== 'UNCERTAIN' && seg.state !== 'FAILED') {
      throw new Error(`Only UNCERTAIN or FAILED segments can be reconciled (got ${seg.state}).`)
    }
    if (action === 'requeue') {
      seg.state = 'QUEUED'
      seg.queuedAtMs = Date.now()
      seg.reason = 'Approved by user for queued delivery.'
    } else if (action === 'mark_verified') {
      seg.state = 'VERIFIED'
      seg.verifiedChars = seg.expectedChars
      seg.verifiedAtMs = Date.now()
      seg.reason = 'Marked verified during manual reconciliation.'
    } else {
      seg.state = 'MATCHED'
      seg.reason = 'Dismissed by user review.'
    }
    return { ...seg }
  }

  getSegments(): readonly LedgerSegment[] {
    return this.segments.map((s) => ({ ...s }))
  }

  getQueuedSegments(): LedgerSegment[] {
    return this.segments.filter((s) => s.state === 'QUEUED').map((s) => ({ ...s }))
  }

  getHeldSegments(): LedgerSegment[] {
    return this.segments
      .filter((s) => s.state === 'UNCERTAIN' || s.state === 'FAILED')
      .map((s) => ({ ...s }))
  }

  getCounters() {
    let charsQueued = 0
    let charsVerified = 0
    let charsHeld = 0
    let queueDepth = 0
    let backlogChars = 0
    let uncertainCount = 0
    let failedCount = 0
    let verifiedCount = 0

    for (const seg of this.segments) {
      if (seg.state === 'QUEUED') {
        queueDepth++
        backlogChars += seg.expectedChars
        charsQueued += seg.expectedChars
      } else if (seg.state === 'DELIVERING') {
        charsQueued += seg.expectedChars
      } else if (seg.state === 'VERIFIED') {
        charsQueued += seg.expectedChars
        charsVerified += seg.verifiedChars
        verifiedCount++
      } else if (seg.state === 'UNCERTAIN') {
        uncertainCount++
        charsHeld += seg.expectedChars
      } else if (seg.state === 'FAILED') {
        failedCount++
        charsHeld += seg.expectedChars
      }
    }

    return {
      charsDetected: this.totalCharsDetected,
      charsNew: this.totalCharsNew,
      charsQueued,
      charsVerified,
      charsHeld,
      duplicatesPrevented: this.totalDuplicatesPrevented,
      queueDepth,
      backlogChars,
      uncertainCount,
      failedCount,
      verifiedCount,
    }
  }

  reset(): void {
    this.segments = []
    this.nextId = 1
    this.seenKeys.clear()
    this.totalCharsDetected = 0
    this.totalCharsNew = 0
    this.totalDuplicatesPrevented = 0
  }

  private requireSegment(id: string): LedgerSegment {
    const found = this.segments.find((s) => s.id === id)
    if (!found) throw new Error(`Unknown ledger segment: ${id}`)
    return found
  }
}

export type { LedgerState }
