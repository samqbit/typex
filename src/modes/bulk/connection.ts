import type {
  BulkChunkResult,
  BulkDriver,
  BulkSingleResult,
  BulkVerifyResult,
} from '../../engine/bulk.ts'
import type { NativeCgDispatchTelemetry } from '../../engine/cgevent.ts'
import type { Availability, Control, TargetApp } from '../external/connection.ts'
import type { TransportKind } from '../external/macos/bridge.ts'

export interface BulkHostAdapter extends BulkDriver {
  initialize(): Promise<Availability>
  requestPermission?(): Promise<Availability>
  connect(id: string): Promise<TargetApp>
  arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void>
  pause(): Promise<void>
  cancel(): void
  setTransport?(transport: TransportKind): void
  getTransport?(): TransportKind
  getTelemetry?(): NativeCgDispatchTelemetry | undefined
  disconnect(): Promise<void>
  dispose(): Promise<void>
  insertSingle(text: string, signal: AbortSignal): Promise<BulkSingleResult>
  insertChunk(text: string, signal: AbortSignal): Promise<BulkChunkResult>
  verifyDocument(signal: AbortSignal): Promise<BulkVerifyResult>
}
