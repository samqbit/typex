import type { Clock } from '../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../engine/cgevent.ts'
import type { TransportKind } from './macos/bridge.ts'

export interface TargetApp {
  id: string
  name: string
  available: boolean
  supportsCorrection?: boolean
}

export type Permission = 'granted' | 'denied' | 'unavailable'
export interface Availability {
  permission: Permission
  targets: TargetApp[]
}

export const errors = {
  permission: 'Accessibility access is required. Check System Settings and refresh.',
  unavailable: 'The selected application is unavailable. Open it and reconnect.',
  focus: 'Focus or selection changed. Put the caret at the end of the selected editor.',
  unsupported: 'This field does not support verified text insertion. Use a plain text editor.',
  unconfirmed: 'The editor contents changed or insertion could not be verified. Check the document before retrying.',
  unauthorized: 'Authorize the selected application and text before starting.',
  cancelled: 'The session was cancelled.',
  transport: 'The desktop bridge is unavailable. Reopen TypeX for macOS.',
} as const
export type ErrorCode = keyof typeof errors

export class AdapterError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode) {
    super(errors[code])
    this.code = code
  }
}

export type Control = 'begin' | 'pause' | 'resume' | 'stop' | ErrorCode

export interface DeliveryStatus {
  method: 'accessibility-insertion' | 'keyboard-events'
  confirmed: number
  failed: number
  unsupported: number
  lastError?: ErrorCode
}

export interface DeliveryReceipt {
  confirmed: string
  verification: 'readback'
}

export interface ExternalAdapter {
  initialize(): Promise<Availability>
  requestPermission?(): Promise<Availability>
  checkPermissions(): Promise<Permission>
  checkAvailability(id: string): Promise<boolean>
  connect(id: string): Promise<TargetApp>
  arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  cancel(): void
  deliverText(text: string, signal: AbortSignal): Promise<DeliveryReceipt>
  getDeliveryStatus(): DeliveryStatus
  getClock?(): Clock | undefined
  setTransport?(transport: TransportKind): void
  getTransport?(): TransportKind
  getTelemetry?(): NativeCgDispatchTelemetry | undefined
  disconnect(): Promise<void>
  dispose(): Promise<void>
}
