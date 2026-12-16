import type { Clock } from '../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../engine/cgevent.ts'
import type { OcrHostEvent, OcrSourceInfo } from '../../engine/ocr/types.ts'
import type { Availability, Control, Permission, TargetApp } from '../external/connection.ts'
import type { TransportKind } from '../external/macos/bridge.ts'

export interface LiveOcrAvailability extends Availability {
  screenPermission: Permission
}

export interface StartCaptureOptions {
  sourceKind: 'display' | 'window' | 'region'
  displayId?: number
  windowId?: number
  region?: { x: number; y: number; width: number; height: number }
  fps: number
  includePreview: boolean
  minConfidence: number
  excludeTypeX: boolean
}

export interface PickedRegion {
  cancelled: boolean
  displayId?: number
  region?: { x: number; y: number; width: number; height: number }
}

export interface LiveOcrHostAdapter {
  initialize(): Promise<LiveOcrAvailability>
  requestAxPermission(): Promise<LiveOcrAvailability>
  requestScreenPermission(): Promise<LiveOcrAvailability>
  listSources(): Promise<OcrSourceInfo[]>
  pickRegion(): Promise<PickedRegion>
  startCapture(options: StartCaptureOptions): Promise<{
    capturing: boolean
    paused: boolean
    sourceId: string
    sourceLabel: string
  }>
  pauseCapture(): Promise<void>
  resumeCapture(): Promise<void>
  stopCapture(): Promise<void>
  listenOcr(handler: (event: OcrHostEvent) => void): () => void

  connectTarget(id: string): Promise<TargetApp>
  disconnectTarget(): Promise<void>
  armDelivery(
    authorized: boolean,
    typingMode: 'external' | 'human',
    correctionEnabled: boolean,
    control: (event: Control) => void,
  ): Promise<void>
  pauseDelivery(): Promise<void>
  resumeDelivery(): Promise<void>
  cancelDelivery(): void
  authorizeSegment(text: string): Promise<void>
  commitSegment(): Promise<void>
  deliverPaced(text: string, signal: AbortSignal): Promise<string>
  humanInsert(text: string, signal: AbortSignal): Promise<string>
  humanDeleteBack(countScalars: number, expectedSuffix: string, signal: AbortSignal): Promise<number>
  humanVerifyFinal(expectedTail: string, signal: AbortSignal): Promise<string>
  getClock(): Clock | undefined
  setTransport?(transport: TransportKind): void
  getTransport?(): TransportKind
  getTelemetry?(): NativeCgDispatchTelemetry | undefined
  dispose(): Promise<void>
}
