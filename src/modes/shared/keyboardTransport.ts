import type { Clock } from '../../engine/controller.ts'
import { validateCgEventText, type NativeCgDispatchTelemetry } from '../../engine/cgevent.ts'
import type {
  KeyboardArmOptions,
  KeyboardAvailability,
  KeyboardBulkChunkResult,
  KeyboardBulkSingleResult,
  KeyboardBulkVerifyResult,
  KeyboardEngineCapabilities,
  KeyboardInputEngine,
} from '../../engine/keyboard.ts'
import { featureFlags } from '../../settings/config.ts'
import {
  AdapterError,
  type Control,
  type DeliveryReceipt,
  type DeliveryStatus,
  type Permission,
  type TargetApp,
} from '../external/connection.ts'
import type { Bridge, TransportKind } from '../external/macos/bridge.ts'

export interface SharedTransportOptions {
  bridge?: Bridge
  transport?: TransportKind
  enforceFeatureFlag?: boolean
  inspectOp?: 'inspect' | 'ocrStatus'
}

function buildCapabilities(transport: TransportKind): KeyboardEngineCapabilities {
  if (transport === 'cgevent') {
    return {
      transport: 'cgevent',
      method: 'keyboard-events',
      requiresPostEvent: true,
      requiresLayoutValidation: true,
      supportsBrowserCorrection: true,
      supportsBulkNativeSingleShot: false,
    }
  }
  return {
    transport: 'accessibility',
    method: 'accessibility-insertion',
    requiresPostEvent: false,
    requiresLayoutValidation: false,
    supportsBrowserCorrection: false,
    supportsBulkNativeSingleShot: true,
  }
}

export class SharedKeyboardTransport implements KeyboardInputEngine {
  private bridge?: Bridge
  private _transport: TransportKind
  private enforceFeatureFlag: boolean
  private inspectOp: 'inspect' | 'ocrStatus'
  private connected?: TargetApp
  private run?: string
  private runTransport?: TransportKind
  private phase: 'idle' | 'armed' | 'active' | 'paused' = 'idle'
  private unlisten?: () => void
  private disposed = false
  private writing = false
  private pauseRequested = false
  private inflightOp: Promise<void> | null = null
  private pausing: Promise<void> | null = null
  private generation = 0
  private confirmed = 0
  private failed = 0
  private unsupported = 0
  private lastError?: AdapterError['code']
  private latestTelemetry?: NativeCgDispatchTelemetry

  constructor(options: SharedTransportOptions = {}) {
    this.bridge = options.bridge
    this.enforceFeatureFlag = options.enforceFeatureFlag === true
    this.inspectOp = options.inspectOp ?? 'inspect'
    const requested = options.transport ?? (featureFlags.cgeventEngineEnabled ? 'cgevent' : 'accessibility')
    if (requested === 'cgevent' && this.enforceFeatureFlag && !featureFlags.cgeventEngineEnabled) {
      throw new AdapterError('unauthorized')
    }
    this._transport = requested
  }

  get transport(): TransportKind {
    return this._transport
  }

  get capabilities(): KeyboardEngineCapabilities {
    return buildCapabilities(this._transport)
  }

  setTransport(transport: TransportKind): void {
    if (this.run || this.phase !== 'idle') {
      throw new AdapterError('unauthorized')
    }
    if (transport === 'cgevent' && this.enforceFeatureFlag && !featureFlags.cgeventEngineEnabled) {
      throw new AdapterError('unauthorized')
    }
    this._transport = transport
  }

  private get host(): Bridge {
    if (this.disposed) throw new AdapterError('cancelled')
    if (!this.bridge) throw new AdapterError('transport')
    return this.bridge
  }

  private effectiveTransport(): TransportKind {
    return this.runTransport ?? this._transport
  }

  private decorateTarget(target: TargetApp, transport: TransportKind): TargetApp {
    return transport === 'cgevent'
      ? { ...target, supportsCorrection: true }
      : target
  }

  private async inspectAvailability(op: 'inspect' | 'requestPermission'): Promise<KeyboardAvailability> {
    const activeTransport = this.effectiveTransport()
    if (!this.bridge) {
      return {
        axPermission: 'unavailable',
        postEventPermission: 'unavailable',
        layoutId: 'unknown',
        layoutName: 'Unavailable',
        layoutSupported: false,
        targets: [],
        transport: activeTransport,
      }
    }
    const opName = op === 'inspect' ? this.inspectOp : op
    const info = await this.host.call({ op: opName })
    if (!info.targets || typeof info.granted !== 'boolean') {
      throw new AdapterError('transport')
    }
    const postEventPermission: Permission =
      typeof info.postEventGranted === 'boolean'
        ? (info.postEventGranted ? 'granted' : 'denied')
        : 'unavailable'
    return {
      axPermission: info.granted ? 'granted' : 'denied',
      postEventPermission,
      layoutId: info.layoutId ?? 'unknown',
      layoutName: info.layoutName ?? 'Unknown',
      layoutSupported: info.layoutSupported === true,
      targets: info.targets.map((target) => this.decorateTarget(target, activeTransport)),
      transport: activeTransport,
    }
  }

  async initialize(): Promise<KeyboardAvailability> {
    return this.inspectAvailability('inspect')
  }

  async requestPermission(): Promise<KeyboardAvailability> {
    return this.inspectAvailability('requestPermission')
  }

  async checkPermissions(): Promise<Permission> {
    if (!this.bridge) return 'unavailable'
    const availability = await this.initialize()
    if (this._transport === 'cgevent') {
      return availability.axPermission === 'granted' && availability.postEventPermission === 'granted'
        ? 'granted'
        : 'denied'
    }
    return availability.axPermission
  }

  async checkAvailability(id: string): Promise<boolean> {
    const info = await this.initialize()
    return info.targets.some((target) => target.id === id && target.available)
  }

  async connect(id: string): Promise<TargetApp> {
    if (this.connected) throw new AdapterError('unauthorized')
    const generation = ++this.generation
    const info = await this.initialize()
    if (info.axPermission !== 'granted') throw new AdapterError('permission')
    if (this._transport === 'cgevent') {
      if (info.postEventPermission !== 'granted') throw new AdapterError('permission')
      if (!info.layoutSupported) throw new AdapterError('unsupported')
    }
    const target = info.targets.find((item) => item.id === id && item.available)
    if (!target) throw new AdapterError('unavailable')
    await this.host.call({ op: 'connect', id, transport: this._transport })
    if (this.disposed || this.generation !== generation) {
      await this.host.call({ op: 'disconnect' }).catch(() => {})
      throw new AdapterError('cancelled')
    }
    this.connected = target
    return target
  }

  async arm(options: KeyboardArmOptions, control: (event: Control) => void): Promise<void> {
    if (!this.connected || this.run || this.phase !== 'idle') throw new AdapterError('unauthorized')
    if (!options.authorized) throw new AdapterError('unauthorized')
    const transport = this._transport
    if (transport === 'cgevent' && this.enforceFeatureFlag && !featureFlags.cgeventEngineEnabled) {
      throw new AdapterError('unauthorized')
    }
    if (options.mode !== 'ocr') {
      if (!options.text) throw new AdapterError('unauthorized')
      if (transport === 'cgevent') {
        const check = validateCgEventText(options.text)
        if (!check.valid) throw new AdapterError('unsupported')
      }
    }
    if (transport === 'cgevent') {
      const info = await this.initialize()
      if (info.axPermission !== 'granted' || info.postEventPermission !== 'granted') {
        throw new AdapterError('permission')
      }
      if (!info.layoutSupported) throw new AdapterError('unsupported')
    }

    const run = crypto.randomUUID()
    const generation = ++this.generation
    this.cleanupRun(false)
    this.confirmed = 0
    this.failed = 0
    this.unsupported = 0
    this.lastError = undefined
    this.latestTelemetry = undefined
    this.pauseRequested = false
    this.writing = false
    this.inflightOp = null
    this.pausing = null

    let disposed = false
    this.unlisten = this.host.listen((token, event) => {
      if (disposed || token !== run || this.run !== run) return
      if (event === 'begin') {
        this.phase = 'active'
        this.pauseRequested = false
      }
      if (event === 'resume') {
        this.phase = 'active'
        this.pauseRequested = false
      }
      if (event === 'stop') {
        disposed = true
        this.cleanupRun(false)
        void this.host.call({ op: 'cancel', run }).catch(() => {})
        control(event)
        return
      }
      if (event !== 'pause') {
        if (event !== 'begin' && event !== 'resume') {
          disposed = true
          this.lastError = event
          this.cleanupRun(false)
        }
      }
      control(event)
    })

    try {
      if (options.mode === 'external') {
        await this.host.call({
          op: 'arm',
          text: options.text,
          authorized: true,
          run,
          transport,
        })
      } else if (options.mode === 'bulk') {
        await this.host.call({
          op: 'armBulk',
          text: options.text,
          authorized: true,
          run,
          transport,
        })
      } else if (options.mode === 'human') {
        await this.host.call({
          op: 'armHuman',
          text: options.text,
          authorized: true,
          correctionEnabled: options.correctionEnabled,
          run,
          transport,
        })
      } else {
        await this.host.call({
          op: 'armLiveOcr',
          run,
          authorized: true,
          typingMode: options.typingMode,
          correctionEnabled: options.correctionEnabled,
          transport,
        })
      }
      if (this.disposed || this.generation !== generation) {
        disposed = true
        this.cleanupRun(false)
        await this.host.call({ op: 'cancel', run }).catch(() => {})
        throw new AdapterError('cancelled')
      }
      this.run = run
      this.runTransport = transport
      this.phase = 'armed'
    } catch (error) {
      disposed = true
      this.cleanupRun(false)
      await this.host.call({ op: 'cancel', run }).catch(() => {})
      throw error
    }
  }

  private async runOp<T>(fn: (run: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw new AdapterError('cancelled')
    }
    if (this.phase !== 'active' || this.pauseRequested || !this.run || this.writing) {
      throw new AdapterError('unauthorized')
    }
    const run = this.run
    const generation = this.generation
    this.writing = true
    const onAbort = () => {
      if (this.generation === generation && this.run === run) {
        this.cleanupRun(true)
      }
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const operation = (async () => {
      try {
        const result = await fn(run)
        if (signal?.aborted || this.disposed || this.generation !== generation || this.run !== run) {
          throw new AdapterError('cancelled')
        }
        return result
      } catch (error) {
        if (signal?.aborted || this.disposed || this.generation !== generation || this.run !== run) {
          throw new AdapterError('cancelled')
        }
        const mapped = error instanceof AdapterError ? error : new AdapterError('transport')
        this.lastError = mapped.code
        if (mapped.code === 'unsupported') this.unsupported += 1
        else if (mapped.code !== 'cancelled') this.failed += 1
        this.cleanupRun(true)
        throw mapped
      } finally {
        signal?.removeEventListener('abort', onAbort)
        if (this.generation === generation) {
          this.writing = false
        }
      }
    })()

    this.inflightOp = operation.then(() => undefined, () => undefined)
    try {
      return await operation
    } finally {
      if (this.inflightOp) this.inflightOp = null
    }
  }

  async pause(): Promise<void> {
    if (!this.run || this.phase !== 'active') return
    if (this.pausing) return this.pausing
    this.pauseRequested = true
    const run = this.run
    const generation = this.generation
    this.pausing = (async () => {
      try {
        await this.inflightOp
        if (!this.pauseRequested || this.disposed || this.generation !== generation || this.run !== run || this.phase !== 'active') {
          return
        }
        await this.host.call({ op: 'pause', run })
        if (!this.pauseRequested || this.disposed || this.generation !== generation || this.run !== run || this.phase !== 'active') {
          return
        }
        this.phase = 'paused'
      } finally {
        this.pausing = null
      }
    })()
    return this.pausing
  }

  async resume(): Promise<void> {
    if (!this.run || this.phase !== 'paused') {
      throw new AdapterError('cancelled')
    }
    await this.host.call({ op: 'resume', run: this.run })
  }

  cancel(): void {
    this.cleanupRun(true)
  }

  async typeText(
    text: string,
    signal?: AbortSignal,
  ): Promise<DeliveryReceipt & { telemetry?: NativeCgDispatchTelemetry }> {
    const receipt = await this.runOp(async (run) => {
      const result = await this.host.call({ op: 'write', text, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.confirmed !== 'string' || result.confirmed !== text) {
        throw new AdapterError('unconfirmed')
      }
      return {
        confirmed: result.confirmed,
        verification: 'readback' as const,
        telemetry: result.telemetry,
      }
    }, signal)
    this.confirmed += Array.from(receipt.confirmed).length
    return receipt
  }

  async typeChar(
    char: string,
    signal?: AbortSignal,
  ): Promise<{ confirmed: string; telemetry?: NativeCgDispatchTelemetry }> {
    const receipt = await this.runOp(async (run) => {
      const result = await this.host.call({ op: 'humanInsert', text: char, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.confirmed !== 'string' || result.confirmed !== char) {
        throw new AdapterError('unconfirmed')
      }
      return { confirmed: result.confirmed, telemetry: result.telemetry }
    }, signal)
    this.confirmed += Array.from(receipt.confirmed).length
    return receipt
  }

  async deleteBack(
    countScalars: number,
    expectedSuffix: string,
    signal?: AbortSignal,
  ): Promise<{ deletedChars: number; telemetry?: NativeCgDispatchTelemetry }> {
    return this.runOp(async (run) => {
      const result = await this.host.call({ op: 'humanDelete', countScalars, expectedSuffix, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.deletedChars !== 'number' || result.deletedChars !== countScalars) {
        throw new AdapterError('unconfirmed')
      }
      return { deletedChars: result.deletedChars, telemetry: result.telemetry }
    }, signal)
  }

  async verifyFinal(
    expectedTail: string,
    signal?: AbortSignal,
  ): Promise<{ matched: boolean; confirmed: string; telemetry?: NativeCgDispatchTelemetry }> {
    return this.runOp(async (run) => {
      const result = await this.host.call({ op: 'humanVerify', expectedTail, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.confirmed !== 'string' || result.confirmed !== expectedTail) {
        throw new AdapterError('unconfirmed')
      }
      return { matched: true, confirmed: result.confirmed, telemetry: result.telemetry }
    }, signal)
  }

  async insertBulkSingle(text: string, signal?: AbortSignal): Promise<KeyboardBulkSingleResult> {
    const receipt = await this.runOp(async (run) => {
      const result = await this.host.call({ op: 'bulkSingle', text, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (
        typeof result.confirmedChars !== 'number' ||
        typeof result.insertionMs !== 'number' ||
        typeof result.verificationMs !== 'number'
      ) {
        throw new AdapterError('unconfirmed')
      }
      return {
        confirmedChars: result.confirmedChars,
        insertionMs: result.insertionMs,
        verificationMs: result.verificationMs,
        telemetry: result.telemetry,
      }
    }, signal)
    this.confirmed += receipt.confirmedChars
    return receipt
  }

  async insertBulkChunk(text: string, signal?: AbortSignal): Promise<KeyboardBulkChunkResult> {
    const receipt = await this.runOp(async (run) => {
      const result = await this.host.call({ op: 'bulkChunk', text, run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.confirmedChars !== 'number' || typeof result.insertionMs !== 'number') {
        throw new AdapterError('unconfirmed')
      }
      return {
        confirmedChars: result.confirmedChars,
        insertionMs: result.insertionMs,
        telemetry: result.telemetry,
      }
    }, signal)
    this.confirmed += receipt.confirmedChars
    return receipt
  }

  async verifyBulkDocument(signal?: AbortSignal): Promise<KeyboardBulkVerifyResult> {
    return this.runOp(async (run) => {
      const result = await this.host.call({ op: 'bulkVerify', run })
      if (result.telemetry) this.latestTelemetry = result.telemetry
      if (typeof result.verifiedChars !== 'number' || typeof result.verificationMs !== 'number') {
        throw new AdapterError('unconfirmed')
      }
      return {
        verifiedChars: result.verifiedChars,
        verificationMs: result.verificationMs,
        telemetry: result.telemetry,
      }
    }, signal)
  }

  async authorizeSegment(text: string): Promise<{ authorized: boolean; chars: number }> {
    if (!this.run || (this.phase !== 'active' && this.phase !== 'paused')) {
      throw new AdapterError('unauthorized')
    }
    if (this.effectiveTransport() === 'cgevent') {
      const check = validateCgEventText(text)
      if (!check.valid) throw new AdapterError('unsupported')
    }
    const result = await this.host.call({ op: 'liveOcrAuthorizeSegment', run: this.run, text })
    if (result.authorized !== true) {
      throw new AdapterError('unconfirmed')
    }
    return {
      authorized: true,
      chars: typeof result.chars === 'number' ? result.chars : Array.from(text).length,
    }
  }

  async commitSegment(): Promise<{ committed: boolean }> {
    if (!this.run || (this.phase !== 'active' && this.phase !== 'paused')) {
      throw new AdapterError('unauthorized')
    }
    const result = await this.host.call({ op: 'liveOcrCommitSegment', run: this.run })
    if (result.committed !== true) {
      throw new AdapterError('unconfirmed')
    }
    return { committed: true }
  }

  async clearPending(): Promise<void> {
    if (!this.run) return
    await this.host.call({ op: 'liveOcrClearPending', run: this.run }).catch(() => {})
  }

  getClock(): Clock | undefined {
    if (!this.run || !this.bridge?.createClock) return undefined
    return this.bridge.createClock(this.run)
  }

  status(): DeliveryStatus {
    return {
      method: buildCapabilities(this.effectiveTransport()).method,
      confirmed: this.confirmed,
      failed: this.failed,
      unsupported: this.unsupported,
      lastError: this.lastError,
    }
  }

  getTelemetry(): NativeCgDispatchTelemetry | undefined {
    return this.latestTelemetry
  }

  private cleanupRun(notifyHost: boolean): void {
    this.unlisten?.()
    this.unlisten = undefined
    const run = this.run
    if (run !== undefined) {
      this.generation += 1
    }
    this.run = undefined
    this.runTransport = undefined
    this.phase = 'idle'
    this.pauseRequested = false
    this.writing = false
    this.pausing = null
    if (notifyHost && run && !this.disposed) {
      void this.host.call({ op: 'cancel', run }).catch(() => {})
    }
  }

  disconnect(): void {
    this.generation += 1
    this.cleanupRun(true)
    this.connected = undefined
    this.confirmed = 0
    this.failed = 0
    this.unsupported = 0
    this.lastError = undefined
    this.latestTelemetry = undefined
    if (this.bridge && !this.disposed) {
      void this.host.call({ op: 'disconnect' }).catch(() => {})
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.generation += 1
    this.cleanupRun(true)
    this.connected = undefined
    if (this.bridge) {
      void this.host.call({ op: 'disconnect' }).catch(() => {})
    }
    this.disposed = true
  }
}
