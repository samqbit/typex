import type { BulkChunkResult, BulkSingleResult, BulkVerifyResult } from '../../../engine/bulk.ts'
import { AdapterError, type Availability, type Control, type TargetApp } from '../../external/connection.ts'
import type { Bridge } from '../../external/macos/bridge.ts'
import type { BulkHostAdapter } from '../connection.ts'

export class MacBulkAdapter implements BulkHostAdapter {
  private bridge?: Bridge
  private connected?: TargetApp
  private run?: string
  private phase: 'idle' | 'armed' | 'active' | 'paused' = 'idle'
  private unlisten?: () => void
  private disposed = false
  private writing = false
  private pauseRequested = false
  private inflightOp: Promise<void> | null = null
  private pausing: Promise<void> | null = null
  private generation = 0

  constructor(bridge?: Bridge) {
    this.bridge = bridge
  }

  private get host(): Bridge {
    if (this.disposed) throw new AdapterError('cancelled')
    if (!this.bridge) throw new AdapterError('transport')
    return this.bridge
  }

  async initialize(): Promise<Availability> {
    if (!this.bridge) return { permission: 'unavailable', targets: [] }
    const info = await this.host.call({ op: 'inspect' })
    if (!info.targets || typeof info.granted !== 'boolean') throw new AdapterError('transport')
    return { permission: info.granted ? 'granted' : 'denied', targets: info.targets }
  }

  async requestPermission(): Promise<Availability> {
    if (!this.bridge) return { permission: 'unavailable', targets: [] }
    const info = await this.host.call({ op: 'requestPermission' })
    if (!info.targets || typeof info.granted !== 'boolean') throw new AdapterError('transport')
    return { permission: info.granted ? 'granted' : 'denied', targets: info.targets }
  }

  async connect(id: string): Promise<TargetApp> {
    if (this.connected) throw new AdapterError('unauthorized')
    const generation = ++this.generation
    const info = await this.initialize()
    if (info.permission !== 'granted') throw new AdapterError('permission')
    const target = info.targets.find((item) => item.id === id && item.available)
    if (!target) throw new AdapterError('unavailable')
    if (generation !== this.generation) throw new AdapterError('cancelled')
    await this.host.call({ op: 'connect', id })
    if (generation !== this.generation) throw new AdapterError('cancelled')
    this.connected = target
    return target
  }

  async arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void> {
    if (!authorized || !text || !this.connected || this.run) throw new AdapterError('unauthorized')
    const run = crypto.randomUUID()
    this.run = run
    this.phase = 'armed'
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
      await this.host.call({ op: 'armBulk', run, text, authorized: true })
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
        if (this.inflightOp) await this.inflightOp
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

  private async runOp<T>(signal: AbortSignal, fn: (run: string) => Promise<T>): Promise<T> {
    const run = this.run
    if (signal.aborted) throw new AdapterError('cancelled')
    if (!run || this.phase !== 'active' || this.pauseRequested || this.writing) {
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
    this.inflightOp = settled
    try {
      const value = await fn(run)
      if (this.run !== run || signal.aborted) throw new AdapterError('cancelled')
      return value
    } catch (error) {
      if (this.run !== run) throw new AdapterError('cancelled')
      const failure = error instanceof AdapterError ? error : new AdapterError('transport')
      this.cancel()
      throw failure
    } finally {
      if (this.run === run) {
        this.writing = false
        if (this.inflightOp === settled) this.inflightOp = null
      }
      signal.removeEventListener('abort', abort)
      markSettled()
    }
  }

  async insertSingle(text: string, signal: AbortSignal): Promise<BulkSingleResult> {
    if (!text) throw new AdapterError('unauthorized')
    return this.runOp(signal, async (run) => {
      const reply = await this.host.call({ op: 'bulkSingle', run, text })
      if (
        typeof reply.confirmedChars !== 'number' ||
        typeof reply.insertionMs !== 'number' ||
        typeof reply.verificationMs !== 'number'
      ) {
        throw new AdapterError('unconfirmed')
      }
      return {
        confirmedChars: reply.confirmedChars,
        insertionMs: reply.insertionMs,
        verificationMs: reply.verificationMs,
      }
    })
  }

  async insertChunk(text: string, signal: AbortSignal): Promise<BulkChunkResult> {
    if (!text) throw new AdapterError('unauthorized')
    return this.runOp(signal, async (run) => {
      const reply = await this.host.call({ op: 'bulkChunk', run, text })
      if (typeof reply.confirmedChars !== 'number' || typeof reply.insertionMs !== 'number') {
        throw new AdapterError('unconfirmed')
      }
      return {
        confirmedChars: reply.confirmedChars,
        insertionMs: reply.insertionMs,
      }
    })
  }

  async verifyDocument(signal: AbortSignal): Promise<BulkVerifyResult> {
    return this.runOp(signal, async (run) => {
      const reply = await this.host.call({ op: 'bulkVerify', run })
      if (typeof reply.verifiedChars !== 'number' || typeof reply.verificationMs !== 'number') {
        throw new AdapterError('unconfirmed')
      }
      return {
        verifiedChars: reply.verifiedChars,
        verificationMs: reply.verificationMs,
      }
    })
  }

  cancel(): void {
    const run = this.run
    this.run = undefined
    this.phase = 'idle'
    this.writing = false
    this.pauseRequested = false
    this.inflightOp = null
    this.pausing = null
    this.unlisten?.()
    this.unlisten = undefined
    if (run) void this.bridge?.call({ op: 'cancel', run }).catch(() => {})
  }

  async disconnect(): Promise<void> {
    this.generation++
    this.cancel()
    this.connected = undefined
    if (!this.disposed) await this.bridge?.call({ op: 'disconnect' })
  }

  async dispose(): Promise<void> {
    const cleanup = this.disconnect()
    this.disposed = true
    await cleanup
  }
}
