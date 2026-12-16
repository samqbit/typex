import type { Clock } from '../../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../../engine/cgevent.ts'
import type { KeyboardAvailability, KeyboardInputEngine } from '../../../engine/keyboard.ts'
import type { Availability, Control, Permission, TargetApp } from '../../external/connection.ts'
import type { Bridge, TransportKind } from '../../external/macos/bridge.ts'
import { SharedKeyboardTransport } from '../../shared/keyboardTransport.ts'
import type { HumanHostAdapter } from '../connection.ts'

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

export class MacHumanAdapter implements HumanHostAdapter {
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

  async arm(
    text: string,
    authorized: boolean,
    correctionEnabled: boolean,
    control: (event: Control) => void,
  ): Promise<void> {
    return this.engine.arm({ mode: 'human', text, authorized, correctionEnabled }, control)
  }

  async pause(): Promise<void> {
    return this.engine.pause()
  }

  getClock(): Clock | undefined {
    return this.engine.getClock()
  }

  cancel(): void {
    this.engine.cancel()
  }

  async insertText(text: string, signal: AbortSignal): Promise<string> {
    const res = await this.engine.typeChar(text, signal)
    return res.confirmed
  }

  async deleteBack(countScalars: number, expectedSuffix: string, signal: AbortSignal): Promise<number> {
    const res = await this.engine.deleteBack(countScalars, expectedSuffix, signal)
    return res.deletedChars
  }

  async verifyFinal(expectedTail: string, signal: AbortSignal): Promise<string> {
    const res = await this.engine.verifyFinal(expectedTail, signal)
    return res.confirmed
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
