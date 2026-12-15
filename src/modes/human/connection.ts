import type { Clock } from '../../engine/controller.ts'
import type { HumanDriver } from '../../engine/human.ts'
import type { Availability, Control, TargetApp } from '../external/connection.ts'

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
  disconnect(): Promise<void>
  dispose(): Promise<void>
}
