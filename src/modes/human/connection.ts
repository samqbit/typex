import type { Clock } from '../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../engine/cgevent.ts'
import type { HumanDriver } from '../../engine/human.ts'
import type { Availability, Control, TargetApp } from '../external/connection.ts'
import type { TransportKind } from '../external/macos/bridge.ts'

export interface HumanHostAdapter extends HumanDriver {
  initialize(): Promise<Availability>
  requestPermission?(): Promise<Availability>
  connect(id: string): Promise<TargetApp>
  arm(
    text: string,
    authorized: boolean,
    correctionEnabled: boolean,
    control: (event: Control) => void,
  ): Promise<void>
  pause(): Promise<void>
  getClock?(): Clock | undefined
  cancel(): void
  setTransport?(transport: TransportKind): void
  getTransport?(): TransportKind
  getTelemetry?(): NativeCgDispatchTelemetry | undefined
  disconnect(): Promise<void>
  dispose(): Promise<void>
}
