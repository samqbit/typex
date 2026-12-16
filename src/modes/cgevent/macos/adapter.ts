import type { Clock } from '../../../engine/controller.ts'
import {
  validateCgEventText,
  type CgEventFinalReceipt,
  type CgEventKeystrokeReceipt,
  type CgEventRecoveryReceipt,
  type NativeCgDispatchTelemetry,
} from '../../../engine/cgevent.ts'
import { validateGovernorConfig, type GovernorConfig } from '../../../engine/governor.ts'
import { AdapterError, type Control, type TargetApp } from '../../external/connection.ts'
import type { Bridge } from '../../external/macos/bridge.ts'
import type { CgEventAdapter, CgEventAvailability } from '../connection.ts'

export class MacCgEventAdapter implements CgEventAdapter {
  private bridge?: Bridge
  private connected?: TargetApp
  private run?: string
  private phase: 'idle' | 'armed' | 'active' | 'paused' = 'idle'
  private unlisten?: () => void
  private disposed = false
  private writing = false
  private pauseRequested = false
  private inflightKey: Promise<void> | null = null
  private pausing: Promise<void> | null = null
  private generation = 0
  private latestTelemetry?: NativeCgDispatchTelemetry

  constructor(bridge?: Bridge) {
    this.bridge = bridge
  }

  private get host(): Bridge {
    if (this.disposed) throw new AdapterError('cancelled')
    if (!this.bridge) throw new AdapterError('transport')
    return this.bridge
  }

  async initialize(): Promise<CgEventAvailability> {
    if (!this.bridge) {
      return {
        postEventPermission: 'unavailable',
        axPermission: 'unavailable',
        layoutId: 'unknown',
        layoutName: 'Unavailable',
        layoutSupported: false,
        targets: [],
      }
    }
    const info = await this.host.call({ op: 'cgeventInspect' })
    if (!info.targets || typeof info.postEventGranted !== 'boolean') {
      throw new AdapterError('transport')
    }
    return {
      postEventPermission: info.postEventGranted ? 'granted' : 'denied',
      axPermission: info.granted ? 'granted' : 'denied',
      layoutId: info.layoutId ?? 'unknown',
      layoutName: info.layoutName ?? 'Unknown',
      layoutSupported: info.layoutSupported === true,
      targets: info.targets,
      compatibilityMatrix: info.compatibilityMatrix,
    }
  }

  async requestPermission(): Promise<CgEventAvailability> {
    if (!this.bridge) {
      return this.initialize()
    }
    const info = await this.host.call({ op: 'cgeventRequestPermission' })
    if (!info.targets || typeof info.postEventGranted !== 'boolean') {
      throw new AdapterError('transport')
    }
    return {
      postEventPermission: info.postEventGranted ? 'granted' : 'denied',
      axPermission: info.granted ? 'granted' : 'denied',
      layoutId: info.layoutId ?? 'unknown',
      layoutName: info.layoutName ?? 'Unknown',
      layoutSupported: info.layoutSupported === true,
      targets: info.targets,
      compatibilityMatrix: info.compatibilityMatrix,
    }
  }

  async connect(id: string): Promise<TargetApp> {
    if (this.connected) throw new AdapterError('unauthorized')
    const generation = ++this.generation
    const info = await this.initialize()
    if (info.postEventPermission !== 'granted') throw new AdapterError('permission')
    if (info.axPermission !== 'granted') throw new AdapterError('permission')
    if (!info.layoutSupported) throw new AdapterError('unsupported')
    const target = info.targets.find((item) => item.id === id && item.available)
    if (!target) throw new AdapterError('unavailable')
    if (generation !== this.generation) throw new AdapterError('cancelled')
    await this.host.call({ op: 'cgeventConnect', id })
    if (generation !== this.generation) throw new AdapterError('cancelled')
    this.connected = target
    return target
  }

  async arm(
    text: string,
    authorized: boolean,
    governorConfig: GovernorConfig,
    control: (event: Control) => void,
  ): Promise<void> {
    if (!authorized || !text || !this.connected || this.run) {
      throw new AdapterError('unauthorized')
    }
    // Enforce both character-set validation and governor ceiling before arming
    const charCheck = validateCgEventText(text)
    if (!charCheck.valid) {
      throw new AdapterError('unsupported')
    }
    const validated = validateGovernorConfig(governorConfig)

    const run = crypto.randomUUID()
    this.run = run
    this.phase = 'armed'
    this.latestTelemetry = undefined
    this.unlisten = this.host.listen((token, event) => {
      if (token !== run || run !== this.run) return
      if (event === 'begin' || event === 'resume') {
        if (this.phase !== (event === 'begin' ? 'armed' : 'paused')) return
        this.pauseRequested = false
        this.phase = 'active'
      } else if (event === 'pause') {
        if (this.phase !== 'active') return
      } else {
        this.cancel()
      }
      control(event)
    })

    try {
      await this.host.call({
        op: 'armCgEvent',
        run,
        text,
        authorized: true,
        profile: governorConfig.profile,
        requestedWpm: validated.requestedWpm,
        authorizedEscalationWpm: governorConfig.authorizedEscalationWpm ?? undefined,
      })
    } catch (error) {
      if (this.run === run) this.cancel()
      throw error
    }
  }

  async pause(): Promise<void> {
    const run = this.run
    if (!run || this.phase !== 'active') return
    if (this.pausing) return this.pausing
    this.pauseRequested = true
    let task: Promise<void> | null = null
    task = (async () => {
      try {
        if (this.inflightKey) await this.inflightKey
        if (this.run !== run || this.phase !== 'active' || !this.pauseRequested) return
        this.phase = 'paused'
        await this.host.call({ op: 'pause', run })
      } finally {
        if (this.run === run) this.pauseRequested = false
        if (this.pausing === task) this.pausing = null
      }
    })()
    this.pausing = task
    return task
  }

  async resume(): Promise<void> {
    if (this.run && this.phase === 'paused') {
      await this.host.call({ op: 'resume', run: this.run })
    }
  }

  async sendKey(char: string, signal: AbortSignal): Promise<CgEventKeystrokeReceipt> {
    const run = this.run
    if (signal.aborted) throw new AdapterError('cancelled')
    if (!run || this.phase !== 'active' || this.pauseRequested || this.writing || !char) {
      throw new AdapterError('unauthorized')
    }

    this.writing = true
    const abort = () => {
      if (run === this.run) this.cancel()
    }
    signal.addEventListener('abort', abort, { once: true })
    let markSettled!: () => void
    const settled = new Promise<void>((resolve) => {
      markSettled = resolve
    })
    this.inflightKey = settled

    try {
      const reply = await this.host.call({ op: 'cgeventKey', run, text: char })
      if (reply.telemetry) this.latestTelemetry = reply.telemetry
      if (this.run !== run || signal.aborted) throw new AdapterError('cancelled')
      return {
        dispatched: reply.dispatched === true,
        verification: reply.verification === 'ax-readback' ? 'ax-readback' : 'dispatch-only',
        confirmedText: reply.confirmedText,
        latencyMs: reply.latencyMs,
        syncState: reply.syncState,
        expectedPrefix: reply.expectedPrefix,
        observedText: reply.observedText,
        mismatchKind: reply.mismatchKind,
        mismatchPosition: reply.mismatchPosition,
        telemetry: reply.telemetry,
      }
    } catch (error) {
      if (this.run !== run) throw new AdapterError('cancelled')
      const failure = error instanceof AdapterError ? error : new AdapterError('transport')
      this.cancel()
      throw failure
    } finally {
      if (this.run === run) {
        this.writing = false
        if (this.inflightKey === settled) this.inflightKey = null
      }
      signal.removeEventListener('abort', abort)
      markSettled()
    }
  }

  async recoverMismatch(expectedText: string, signal: AbortSignal): Promise<CgEventRecoveryReceipt> {
    const run = this.run
    if (signal.aborted) throw new AdapterError('cancelled')
    if (!run || this.phase !== 'active' || this.pauseRequested || this.writing) {
      throw new AdapterError('unauthorized')
    }
    const reply = await this.host.call({ op: 'cgeventRecover', run, expectedText })
    if (reply.telemetry) this.latestTelemetry = reply.telemetry
    if (this.run !== run || signal.aborted) throw new AdapterError('cancelled')
    return {
      recovered: reply.recovered === true,
      syncState: reply.syncState ?? (reply.recovered ? 'SYNCHRONIZED' : 'ABORTED'),
      correctionsAttempted: reply.correctionsAttempted ?? 0,
      correctionsVerified: reply.correctionsVerified ?? 0,
      observedText: reply.observedText,
      recoveryDurationMs: reply.recoveryDurationMs ?? 0,
      abortReason: reply.abortReason,
      telemetry: reply.telemetry,
    }
  }

  async verifyFinal(expectedText: string, signal: AbortSignal): Promise<CgEventFinalReceipt> {
    const run = this.run
    if (signal.aborted) throw new AdapterError('cancelled')
    if (!run || this.phase !== 'active' || this.pauseRequested || this.writing) {
      throw new AdapterError('unauthorized')
    }
    const reply = await this.host.call({ op: 'cgeventVerifyFinal', run, expectedText })
    if (reply.telemetry) this.latestTelemetry = reply.telemetry
    if (this.run !== run || signal.aborted) throw new AdapterError('cancelled')
    return {
      matched: reply.matched === true,
      verification: reply.verification === 'ax-readback' ? 'ax-readback' : 'dispatch-only',
      observedTail: reply.observedTail,
      telemetry: reply.telemetry,
    }
  }

  async releaseModifiers(): Promise<NativeCgDispatchTelemetry | void> {
    if (!this.disposed && this.bridge) {
      const reply = await this.bridge.call({ op: 'cgeventReleaseModifiers' }).catch(() => undefined)
      if (reply?.telemetry) {
        this.latestTelemetry = reply.telemetry
        return reply.telemetry
      }
    }
    return this.latestTelemetry
  }

  getTelemetry(): NativeCgDispatchTelemetry | undefined {
    return this.latestTelemetry
  }

  async fetchTelemetry(): Promise<NativeCgDispatchTelemetry | undefined> {
    if (this.disposed || !this.bridge) return this.latestTelemetry
    const reply = await this.bridge.call({ op: 'cgeventTelemetry' }).catch(() => undefined)
    if (reply?.telemetry) this.latestTelemetry = reply.telemetry
    return this.latestTelemetry
  }

  getClock(): Clock | undefined {
    return this.run ? this.bridge?.createClock?.(this.run) : undefined
  }

  cancel(): void {
    const run = this.run
    this.run = undefined
    this.phase = 'idle'
    this.writing = false
    this.pauseRequested = false
    this.inflightKey = null
    this.pausing = null
    this.unlisten?.()
    this.unlisten = undefined
    if (this.bridge && !this.disposed) {
      void this.bridge.call({ op: 'cgeventReleaseModifiers' }).catch(() => {})
    }
    if (run) void this.bridge?.call({ op: 'cancel', run }).catch(() => {})
  }

  async disconnect(): Promise<void> {
    this.generation++
    this.cancel()
    this.connected = undefined
    if (!this.disposed) {
      await this.bridge?.call({ op: 'cgeventDisconnect' }).catch(() => {})
    }
  }

  async dispose(): Promise<void> {
    const cleanup = this.disconnect()
    this.disposed = true
    await cleanup
  }
}
