import type { Clock } from '../../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../../engine/cgevent.ts'
import type { KeyboardAvailability, KeyboardInputEngine } from '../../../engine/keyboard.ts'
import {
  type Availability,
  type Control,
  type DeliveryReceipt,
  type DeliveryStatus,
  type ExternalAdapter,
  type Permission,
  type TargetApp,
} from '../connection.ts'
import type { Bridge, TransportKind } from './bridge.ts'
import { SharedKeyboardTransport } from '../../shared/keyboardTransport.ts'

function toAvailability(info: KeyboardAvailability): Availability {
  let permission: Permission = info.axPermission
  if (info.transport === 'cgevent' && permission !== 'unavailable') {
    permission =
      info.axPermission === 'granted' && info.postEventPermission === 'granted'
        ? 'granted'
        : 'denied'
  }
  return {
    permission,
    targets: info.targets,
  }
}

export class MacAdapter implements ExternalAdapter {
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

  async checkPermissions(): Promise<Permission> {
    return this.engine.checkPermissions()
  }

  async checkAvailability(id: string): Promise<boolean> {
    return this.engine.checkAvailability(id)
  }

  async connect(id: string): Promise<TargetApp> {
    return this.engine.connect(id)
  }

  async arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void> {
    return this.engine.arm({ mode: 'external', text, authorized }, control)
  }

  async pause(): Promise<void> {
    return this.engine.pause()
  }

  async resume(): Promise<void> {
    return this.engine.resume()
  }

  cancel(): void {
    this.engine.cancel()
  }

  async deliverText(text: string, signal: AbortSignal): Promise<DeliveryReceipt> {
    const res = await this.engine.typeText(text, signal)
    return { confirmed: res.confirmed, verification: res.verification }
  }

  getDeliveryStatus(): DeliveryStatus {
    return this.engine.status()
  }

  getClock(): Clock | undefined {
    return this.engine.getClock()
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
