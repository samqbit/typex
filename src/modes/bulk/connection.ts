import type {
  BulkChunkResult,
  BulkDriver,
  BulkSingleResult,
  BulkVerifyResult,
} from '../../engine/bulk.ts'
import type { Availability, Control, TargetApp } from '../external/connection.ts'

export interface BulkHostAdapter extends BulkDriver {
  initialize(): Promise<Availability>
  requestPermission?(): Promise<Availability>
  connect(id: string): Promise<TargetApp>
  arm(text: string, authorized: boolean, control: (event: Control) => void): Promise<void>
  pause(): Promise<void>
  cancel(): void
  disconnect(): Promise<void>
  dispose(): Promise<void>
  insertSingle(text: string, signal: AbortSignal): Promise<BulkSingleResult>
  insertChunk(text: string, signal: AbortSignal): Promise<BulkChunkResult>
  verifyDocument(signal: AbortSignal): Promise<BulkVerifyResult>
}
