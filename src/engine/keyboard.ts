import type { Clock } from './controller.ts'
import type { NativeCgDispatchTelemetry } from './cgevent.ts'
import type { Control, DeliveryReceipt, DeliveryStatus, Permission, TargetApp } from '../modes/external/connection.ts'
import type { TransportKind } from '../modes/external/macos/bridge.ts'

export type TransportBackend = 'accessibility-insertion' | 'cgevent-keyboard'

export interface KeyboardEngineCapabilities {
  transport: TransportKind
  method: DeliveryStatus['method']
  requiresPostEvent: boolean
  requiresLayoutValidation: boolean
  supportsBrowserCorrection: boolean
  supportsBulkNativeSingleShot: boolean
}

export interface KeyboardAvailability {
  axPermission: Permission
  postEventPermission: Permission
  layoutId: string
  layoutName: string
  layoutSupported: boolean
  targets: TargetApp[]
  transport: TransportKind
}

export type KeyboardArmOptions =
  | {
      mode: 'external'
      text: string
      authorized: boolean
    }
  | {
      mode: 'bulk'
      text: string
      authorized: boolean
    }
  | {
      mode: 'human'
      text: string
      authorized: boolean
      correctionEnabled: boolean
    }
  | {
      mode: 'ocr'
      authorized: boolean
      typingMode: 'external' | 'human'
      correctionEnabled: boolean
    }

export interface KeyboardBulkSingleResult {
  confirmedChars: number
  insertionMs: number
  verificationMs: number
  telemetry?: NativeCgDispatchTelemetry
}

export interface KeyboardBulkChunkResult {
  confirmedChars: number
  insertionMs: number
  telemetry?: NativeCgDispatchTelemetry
}

export interface KeyboardBulkVerifyResult {
  verifiedChars: number
  verificationMs: number
  telemetry?: NativeCgDispatchTelemetry
}

export interface KeyboardSegmentVerifyResult {
  matched: boolean
  confirmed: string
  telemetry?: NativeCgDispatchTelemetry
}

export interface KeyboardInputEngine {
  readonly transport: TransportKind
  readonly capabilities: KeyboardEngineCapabilities
  setTransport(transport: TransportKind): void
  initialize(): Promise<KeyboardAvailability>
  requestPermission(): Promise<KeyboardAvailability>
  checkPermissions(): Promise<Permission>
  checkAvailability(id: string): Promise<boolean>
  connect(id: string): Promise<TargetApp>
  arm(options: KeyboardArmOptions, control: (event: Control) => void): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  cancel(): void
  typeText(text: string, signal?: AbortSignal): Promise<DeliveryReceipt & { telemetry?: NativeCgDispatchTelemetry }>
  typeChar(char: string, signal?: AbortSignal): Promise<{ confirmed: string; telemetry?: NativeCgDispatchTelemetry }>
  deleteBack(
    countScalars: number,
    expectedSuffix: string,
    signal?: AbortSignal,
  ): Promise<{ deletedChars: number; telemetry?: NativeCgDispatchTelemetry }>
  verifyFinal(
    expectedTail: string,
    signal?: AbortSignal,
  ): Promise<{ matched: boolean; confirmed: string; telemetry?: NativeCgDispatchTelemetry }>
  insertBulkSingle(
    text: string,
    signal?: AbortSignal,
  ): Promise<KeyboardBulkSingleResult>
  insertBulkChunk(
    text: string,
    signal?: AbortSignal,
  ): Promise<KeyboardBulkChunkResult>
  verifyBulkDocument(signal?: AbortSignal): Promise<KeyboardBulkVerifyResult>
  authorizeSegment(text: string): Promise<{ authorized: boolean; chars: number }>
  commitSegment(): Promise<{ committed: boolean }>
  clearPending(): Promise<void>
  getClock(): Clock | undefined
  status(): DeliveryStatus
  getTelemetry(): NativeCgDispatchTelemetry | undefined
  disconnect(): void
  dispose(): void
}
