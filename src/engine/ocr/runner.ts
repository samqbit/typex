import { startTyping, type Clock, type TypingController } from '../controller.ts'
import { startHumanTyping, type HumanController, type HumanMeasurement } from '../human.ts'
import { calculateWpm } from '../metrics.ts'
import type { DeliveryLedger } from './ledger.ts'
import type { LiveOcrTypingSettings } from './types.ts'

export type RunnerPhase = 'idle' | 'armed' | 'running' | 'paused' | 'stopped' | 'failed'

export interface LiveOcrDeliveryDriver {
  authorizeSegment(text: string): Promise<void>
  commitSegment(): Promise<void>
  deliverPaced(text: string, signal: AbortSignal): Promise<string>
  humanInsert(text: string, signal: AbortSignal): Promise<string>
  humanDeleteBack(countScalars: number, expectedSuffix: string, signal: AbortSignal): Promise<number>
  humanVerifyFinal(expectedTail: string, signal: AbortSignal): Promise<string>
  getClock?(): Clock | undefined
  pauseHost?(): Promise<void>
}

export interface RunnerSnapshot {
  phase: RunnerPhase
  currentSegmentId: string | null
  currentSegmentText: string
  currentSegmentProgress: number
  deliveredChars: number
  verifiedChars: number
  activeDeliveryMs: number
  actualWpm: number | null
  blockedReason?: string
}

export class LiveOcrQueueRunner {
  private ledger: DeliveryLedger
  private driver: LiveOcrDeliveryDriver
  private getSettings: () => LiveOcrTypingSettings
  private supportsCorrection: boolean
  private onUpdate: (snapshot: RunnerSnapshot) => void

  private phase: RunnerPhase = 'idle'
  private activeChild: TypingController | HumanController | null = null
  private currentSegId: string | null = null
  private currentSegText = ''
  private currentChildDelivered = 0
  private currentSegLength = 0
  private completedDeliveredChars = 0
  private completedVerifiedChars = 0
  private completedActiveMs = 0
  private currentSegElapsedMs = 0
  private blockedReason?: string
  private pumping = false
  private pausedBeforeDispatch = false

  constructor(
    ledger: DeliveryLedger,
    driver: LiveOcrDeliveryDriver,
    getSettings: () => LiveOcrTypingSettings,
    onUpdate: (snapshot: RunnerSnapshot) => void,
    supportsCorrection = true,
  ) {
    this.ledger = ledger
    this.driver = driver
    this.getSettings = getSettings
    this.onUpdate = onUpdate
    this.supportsCorrection = supportsCorrection
  }

  getPhase(): RunnerPhase {
    return this.phase
  }

  snapshot(): RunnerSnapshot {
    const totalDelivered = this.completedDeliveredChars + this.currentChildDelivered
    const totalMs = this.completedActiveMs + this.currentSegElapsedMs
    return {
      phase: this.phase,
      currentSegmentId: this.currentSegId,
      currentSegmentText: this.currentSegText,
      currentSegmentProgress:
        this.currentSegLength > 0 ? this.currentChildDelivered / this.currentSegLength : 0,
      deliveredChars: totalDelivered,
      verifiedChars: this.completedVerifiedChars,
      activeDeliveryMs: totalMs,
      actualWpm: calculateWpm(this.completedVerifiedChars, totalMs),
      blockedReason: this.blockedReason,
    }
  }

  setArmed(): void {
    this.blockedReason = undefined
    this.phase = 'armed'
    this.emit()
  }

  begin(): void {
    if (this.phase !== 'armed' && this.phase !== 'idle') return
    this.blockedReason = undefined
    this.phase = 'running'
    this.pausedBeforeDispatch = false
    this.emit()
    void this.pump()
  }

  notifyNewQueued(): void {
    if (this.phase === 'running' && !this.activeChild && !this.pumping && !this.blockedReason) {
      void this.pump()
    }
  }

  pause(): void {
    if (this.phase !== 'running') return
    if (this.activeChild) {
      this.activeChild.pause()
    } else {
      this.pausedBeforeDispatch = true
      this.phase = 'paused'
      void this.driver.pauseHost?.().catch(() => {})
      this.emit()
    }
  }

  resume(): void {
    if (this.phase !== 'paused') return
    this.phase = 'running'
    this.pausedBeforeDispatch = false
    if (this.activeChild) {
      this.activeChild.resume()
      this.emit()
    } else {
      this.emit()
      void this.pump()
    }
  }

  stop(reason?: string): void {
    if (this.phase === 'idle' || this.phase === 'stopped') return
    this.phase = 'stopped'
    this.pausedBeforeDispatch = false
    const child = this.activeChild
    if (child) {
      child.stop()
      this.activeChild = null
    } else if (this.currentSegId) {
      this.reconcileActiveFailure(this.currentChildDelivered, reason ?? 'Session stopped.', false)
    }
    this.emit()
  }

  fail(reason: string): void {
    if (this.phase === 'failed') return
    this.blockedReason = reason
    this.phase = 'failed'
    this.pausedBeforeDispatch = false
    const child = this.activeChild
    if (child) {
      // Trigger failure cleanly if still active
      child.stop()
      this.activeChild = null
    }
    this.emit()
  }

  clearBlockAndContinue(): void {
    this.blockedReason = undefined
    if (this.phase === 'failed') {
      this.phase = 'idle'
    }
    this.emit()
  }

  resetStats(): void {
    this.activeChild?.stop()
    this.activeChild = null
    this.phase = 'idle'
    this.currentSegId = null
    this.currentSegText = ''
    this.currentChildDelivered = 0
    this.currentSegLength = 0
    this.completedDeliveredChars = 0
    this.completedVerifiedChars = 0
    this.completedActiveMs = 0
    this.currentSegElapsedMs = 0
    this.blockedReason = undefined
    this.pausedBeforeDispatch = false
    this.emit()
  }

  private emit(): void {
    this.onUpdate(this.snapshot())
  }

  private reconcileActiveFailure(delivered: number, reason: string, uncertain: boolean): void {
    const id = this.currentSegId
    if (!id) return
    if (!uncertain && delivered === 0) {
      this.ledger.requeueUnstarted(id, reason)
    } else {
      this.ledger.markPartialFailure(id, delivered, reason, uncertain)
    }
    this.completedDeliveredChars += delivered
    if (delivered > 0 && delivered < this.currentSegLength) {
      this.completedVerifiedChars += delivered
    }
    this.currentSegId = null
    this.currentSegText = ''
    this.currentChildDelivered = 0
    this.currentSegLength = 0
    this.currentSegElapsedMs = 0
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.phase !== 'running' || this.activeChild || this.blockedReason) return
    if (this.ledger.hasUncertainBlocking()) return

    this.pumping = true
    try {
      const next = this.ledger.nextQueued()
      if (!next) return

      this.currentSegId = next.id
      this.currentSegText = next.rawText
      this.currentChildDelivered = 0
      this.currentSegLength = next.expectedChars
      this.currentSegElapsedMs = 0
      this.ledger.markDelivering(next.id)
      this.emit()

      await this.driver.authorizeSegment(next.rawText)
      if (this.phase !== 'running' || this.pausedBeforeDispatch) {
        if (this.currentSegId === next.id) {
          this.ledger.requeueUnstarted(next.id, 'Paused before dispatch.')
          this.currentSegId = null
          this.currentSegText = ''
          this.currentSegLength = 0
        }
        return
      }

      const settings = this.getSettings()
      if (settings.typingMode === 'human') {
        this.launchHumanSegment(next.id, next.rawText, settings)
      } else {
        this.launchPacedSegment(next.id, next.rawText, settings)
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to start queued segment.'
      this.blockedReason = msg
      this.reconcileActiveFailure(0, msg, true)
      this.phase = 'failed'
      this.emit()
    } finally {
      this.pumping = false
    }
  }

  private launchPacedSegment(segId: string, text: string, settings: LiveOcrTypingSettings): void {
    let lastDelivered = 0
    const clock = this.driver.getClock?.()
    this.activeChild = startTyping(
      text,
      settings.targetWpm,
      {
        deliver: (chunk, signal) => this.driver.deliverPaced(chunk, signal),
      },
      (m) => {
        if (this.currentSegId !== segId) return
        lastDelivered = m.delivered
        this.currentChildDelivered = m.delivered
        this.currentSegElapsedMs = m.elapsedMs

        if (m.status === 'paused') {
          this.phase = 'paused'
          void this.driver.pauseHost?.().catch(() => {})
          this.emit()
          return
        }

        if (m.status === 'completed') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          this.completedDeliveredChars += m.delivered
          this.completedVerifiedChars += m.delivered
          this.currentSegId = null
          this.currentSegText = ''
          this.currentChildDelivered = 0
          this.currentSegLength = 0
          this.currentSegElapsedMs = 0

          void this.driver
            .commitSegment()
            .then(() => {
              this.ledger.markVerified(segId, m.delivered)
              this.emit()
              if (this.phase === 'running') void this.pump()
            })
            .catch((err) => {
              const reason = err instanceof Error ? err.message : 'Segment commit verification failed.'
              this.ledger.markPartialFailure(segId, 0, reason, true)
              this.blockedReason = reason
              this.phase = 'failed'
              this.emit()
            })
          return
        }

        if (m.status === 'failed') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          const reason = m.error ?? 'External delivery failed.'
          this.reconcileActiveFailure(lastDelivered, reason, true)
          this.blockedReason = reason
          this.phase = 'failed'
          this.emit()
          return
        }

        if (m.status === 'stopped') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          const failed = this.phase === 'failed'
          this.reconcileActiveFailure(
            lastDelivered,
            failed ? (this.blockedReason ?? 'Delivery failed.') : 'Stopped during delivery.',
            failed,
          )
          if (!failed) this.phase = 'stopped'
          this.emit()
          return
        }

        this.emit()
      },
      clock,
    )
  }

  private launchHumanSegment(segId: string, text: string, settings: LiveOcrTypingSettings): void {
    const clampedWpm = Math.min(150, Math.max(20, settings.targetWpm))
    const correctionEnabled = this.supportsCorrection && settings.accuracy.correctionEnabled
    const clock = this.driver.getClock?.()
    const sleep = clock
      ? (ms: number, signal: AbortSignal) => {
          if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
          return new Promise<void>((resolve, reject) => {
            const cancelTimer = clock.schedule(() => {
              signal.removeEventListener('abort', onAbort)
              resolve()
            }, ms)
            function onAbort() {
              cancelTimer()
              reject(new DOMException('Aborted', 'AbortError'))
            }
            signal.addEventListener('abort', onAbort, { once: true })
          })
        }
      : undefined

    let lastDelivered = 0
    this.activeChild = startHumanTyping(
      text,
      {
        targetWpm: clampedWpm,
        consistency: settings.consistency,
        accuracy: {
          ...settings.accuracy,
          correctionEnabled,
        },
      },
      {
        insertText: (chunk, signal) => this.driver.humanInsert(chunk, signal),
        deleteBack: (count, suffix, signal) => this.driver.humanDeleteBack(count, suffix, signal),
        verifyFinal: (tail, signal) => this.driver.humanVerifyFinal(tail, signal),
      },
      (m: HumanMeasurement) => {
        if (this.currentSegId !== segId) return
        lastDelivered = m.deliveredChars
        this.currentChildDelivered = m.deliveredChars
        this.currentSegElapsedMs = m.elapsedMs

        if (m.status === 'paused') {
          this.phase = 'paused'
          void this.driver.pauseHost?.().catch(() => {})
          this.emit()
          return
        }

        if (m.status === 'completed') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          this.completedDeliveredChars += m.verifiedChars
          this.completedVerifiedChars += m.verifiedChars
          this.currentSegId = null
          this.currentSegText = ''
          this.currentChildDelivered = 0
          this.currentSegLength = 0
          this.currentSegElapsedMs = 0

          void this.driver
            .commitSegment()
            .then(() => {
              this.ledger.markVerified(segId, m.expectedChars)
              this.emit()
              if (this.phase === 'running') void this.pump()
            })
            .catch((err) => {
              const reason = err instanceof Error ? err.message : 'Segment commit verification failed.'
              this.ledger.markPartialFailure(segId, 0, reason, true)
              this.blockedReason = reason
              this.phase = 'failed'
              this.emit()
            })
          return
        }

        if (m.status === 'failed') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          const reason = m.error ?? 'Human Mode delivery failed.'
          this.reconcileActiveFailure(lastDelivered, reason, true)
          this.blockedReason = reason
          this.phase = 'failed'
          this.emit()
          return
        }

        if (m.status === 'stopped') {
          this.activeChild = null
          this.completedActiveMs += m.elapsedMs
          const failed = this.phase === 'failed'
          this.reconcileActiveFailure(
            lastDelivered,
            failed ? (this.blockedReason ?? 'Human Mode delivery failed.') : 'Stopped during Human Mode delivery.',
            failed,
          )
          if (!failed) this.phase = 'stopped'
          this.emit()
          return
        }

        this.emit()
      },
      { sleep },
    )
  }
}
