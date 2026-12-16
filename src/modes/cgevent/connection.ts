import type { Clock } from '../../engine/controller.ts'
import type {
  CgEventFinalReceipt,
  CgEventKeystrokeReceipt,
  CgEventRecoveryReceipt,
  NativeCgDispatchTelemetry,
} from '../../engine/cgevent.ts'
import type { GovernorConfig } from '../../engine/governor.ts'
import type { Control, Permission, TargetApp } from '../external/connection.ts'

export interface CgEventCompatibilityEntry {
  id: string
  name: string
  verification: 'ax-readback' | 'dispatch-only' | string
  editabilityCheck: string
  notes: string
}

export interface CgEventAvailability {
  postEventPermission: Permission
  axPermission: Permission
  layoutId: string
  layoutName: string
  layoutSupported: boolean
  targets: TargetApp[]
  compatibilityMatrix?: CgEventCompatibilityEntry[]
}

export interface CgEventAdapter {
  initialize(): Promise<CgEventAvailability>
  requestPermission(): Promise<CgEventAvailability>
  connect(id: string): Promise<TargetApp>
  arm(
    text: string,
    authorized: boolean,
    governorConfig: GovernorConfig,
    control: (event: Control) => void,
  ): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  cancel(): void
  sendKey(char: string, signal: AbortSignal): Promise<CgEventKeystrokeReceipt>
  recoverMismatch?(expectedText: string, signal: AbortSignal): Promise<CgEventRecoveryReceipt>
  verifyFinal?(expectedText: string, signal: AbortSignal): Promise<CgEventFinalReceipt>
  releaseModifiers(): Promise<NativeCgDispatchTelemetry | void>
  getTelemetry?(): NativeCgDispatchTelemetry | undefined
  fetchTelemetry?(): Promise<NativeCgDispatchTelemetry | undefined>
  getClock?(): Clock | undefined
  disconnect(): Promise<void>
  dispose(): Promise<void>
}
