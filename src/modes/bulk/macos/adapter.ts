import type {
  BulkChunkResult,
  BulkSingleResult,
  BulkVerifyResult,
} from '../../../engine/bulk.ts'
import type { NativeCgDispatchTelemetry } from '../../../engine/cgevent.ts'
import type { KeyboardAvailability, KeyboardInputEngine } from '../../../engine/keyboard.ts'
import type { Availability, Control, Permission, TargetApp } from '../../external/connection.ts'
import type { Bridge, TransportKind } from '../../external/macos/bridge.ts'
import { SharedKeyboardTransport } from '../../shared/keyboardTransport.ts'
import type { BulkHostAdapter } from '../connection.ts'

function toAvailability(info: KeyboardAvailability): Availability {
  let permission: Permission = info.axPermission
  if (info.transport === 'cgevent' && permission !== 'unavailable') {
    permission =
      info.axPermission === 'granted' && info.postEventPermission === 'granted'
        ? 'granted'
        : 'denied'
  }
  return { permission, targets: info.targets }
}

export class MacBulkAdapter implements BulkHostAdapter {
  private readonly engine: KeyboardInputEngine

  constructor(bridge?: Bridge, transport?: TransportKind, engine?: KeyboardInputEngine) {
    this.engine = engine ?? new SharedKeyboardTransport({ bridge, transport })
  }

  setTransport(transport: TransportKind): void {
    this.engine.setTransport(transport)
  }

  getTransport(): TransportKind {
    return this.engine.transport
  }

  async initialize(): Promise<Availability> {
    return toAvailability(await this.engine.initialize())
  }

  async requestPermission(): Promise<Availability> {
    return toAvailability(await this.engine.requestPermission())
  }

  async connect(id: string): Promise<TargetApp> {
    return this.engine.connect(id)
  }

  async arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void> {
    return this.engine.arm({ mode: 'bulk', text, authorized }, control)
  }

  async pause(): Promise<void> {
    return this.engine.pause()
  }

  cancel(): void {
    this.engine.cancel()
  }

  async insertSingle(text: string, signal: AbortSignal): Promise<BulkSingleResult> {
    const res = await this.engine.insertBulkSingle(text, signal)
    return {
      confirmedChars: res.confirmedChars,
      insertionMs: res.insertionMs,
      verificationMs: res.verificationMs,
    }
  }

  async insertChunk(text: string, signal: AbortSignal): Promise<BulkChunkResult> {
    const res = await this.engine.insertBulkChunk(text, signal)
    return {
      confirmedChars: res.confirmedChars,
      insertionMs: res.insertionMs,
    }
  }

  async verifyDocument(signal: AbortSignal): Promise<BulkVerifyResult> {
    const res = await this.engine.verifyBulkDocument(signal)
    return {
      verifiedChars: res.verifiedChars,
      verificationMs: res.verificationMs,
    }
  }

  getTelemetry(): NativeCgDispatchTelemetry | undefined {
    return this.engine.getTelemetry()
  }

  async disconnect(): Promise<void> {
    this.engine.disconnect()
  }

  async dispose(): Promise<void> {
    this.engine.dispose()
  }
}
