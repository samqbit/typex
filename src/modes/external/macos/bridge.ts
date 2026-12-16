import type { Clock } from '../../../engine/controller.ts'
import type {
  CgEventSyncState,
  CgEventVerificationMode,
  CgMismatchKind,
  NativeCgDispatchTelemetry,
} from '../../../engine/cgevent.ts'
import type { GovernorProfileName } from '../../../engine/governor.ts'
import type { OcrHostEvent, OcrSourceInfo } from '../../../engine/ocr/types.ts'
import type { CgEventCompatibilityEntry } from '../../cgevent/connection.ts'
import { AdapterError, errors, type Control, type TargetApp } from '../connection.ts'

export type TransportKind = 'accessibility' | 'cgevent'

export type Command =
  | {op: 'inspect' | 'requestPermission' | 'disconnect'}
  | {op: 'openSystemSettings'; section: 'accessibility' | 'postEvent' | 'screenRecording'}
  | {op: 'connect'; id: string; transport?: TransportKind}
  | {op: 'arm' | 'armBulk'; text: string; authorized: true; run: string; transport?: TransportKind}
  | {op: 'armHuman'; text: string; authorized: true; correctionEnabled: boolean; run: string; transport?: TransportKind}
  | {op: 'armLiveOcr'; run: string; authorized: true; typingMode: 'external' | 'human'; correctionEnabled: boolean; transport?: TransportKind}
  | {
      op: 'armCgEvent'
      text: string
      authorized: true
      run: string
      profile: GovernorProfileName
      requestedWpm: number
      authorizedEscalationWpm?: number
    }
  | {
      op:
        | 'cgeventInspect'
        | 'cgeventRequestPermission'
        | 'cgeventReleaseModifiers'
        | 'cgeventTelemetry'
        | 'cgeventDisconnect'
    }
  | {op: 'cgeventConnect'; id: string}
  | {op: 'cgeventKey'; text: string; run: string}
  | {op: 'cgeventRecover'; expectedText: string; run: string}
  | {op: 'cgeventVerifyFinal'; expectedText: string; run: string}
  | {op: 'liveOcrAuthorizeSegment'; run: string; text: string}
  | {op: 'liveOcrCommitSegment' | 'liveOcrClearPending'; run: string}
  | {op: 'write' | 'bulkSingle' | 'bulkChunk' | 'humanInsert'; text: string; run: string}
  | {op: 'humanDelete'; countScalars: number; expectedSuffix: string; run: string}
  | {op: 'humanVerify'; expectedTail: string; run: string}
  | {op: 'bulkVerify'; run: string}
  | {op: 'pause' | 'resume' | 'cancel'; run: string}
  | {op: 'schedule'; run: string; id: string; ms: number}
  | {op: 'unschedule'; id: string}
  | {op: 'ocrStatus' | 'ocrRequestPermission' | 'ocrListSources' | 'ocrPickRegion' | 'ocrPauseCapture' | 'ocrResumeCapture' | 'ocrStopCapture'}
  | {
      op: 'ocrStartCapture'
      sourceKind: 'display' | 'window' | 'region'
      displayId?: number
      windowId?: number
      region?: { x: number; y: number; width: number; height: number }
      fps: number
      includePreview: boolean
      minConfidence: number
      excludeTypeX: boolean
    }

export interface Reply {
  targets?: TargetApp[]
  granted?: boolean
  postEventGranted?: boolean
  connectedTarget?: (TargetApp & { mode?: string }) | null
  opened?: boolean
  layoutId?: string
  layoutName?: string
  layoutSupported?: boolean
  dispatched?: boolean
  verification?: CgEventVerificationMode
  confirmedText?: string
  matched?: boolean
  observedTail?: string
  latencyMs?: number
  syncState?: CgEventSyncState
  expectedPrefix?: string
  observedText?: string
  mismatchKind?: CgMismatchKind
  mismatchPosition?: number
  recovered?: boolean
  correctionsAttempted?: number
  correctionsVerified?: number
  recoveryDurationMs?: number
  abortReason?: string
  telemetry?: NativeCgDispatchTelemetry
  compatibilityMatrix?: CgEventCompatibilityEntry[]
  screenPermission?: boolean
  sources?: OcrSourceInfo[]
  cancelled?: boolean
  displayId?: number
  region?: { x: number; y: number; width: number; height: number }
  capturing?: boolean
  paused?: boolean
  sourceId?: string
  sourceLabel?: string
  authorized?: boolean
  chars?: number
  committed?: boolean
  cleared?: boolean
  confirmed?: string
  confirmedChars?: number
  verifiedChars?: number
  deletedChars?: number
  insertionMs?: number
  verificationMs?: number
}

export interface Bridge {
  call(command: Command): Promise<Reply>
  listen(handler:(token: string, event: Control)=>void): () => void
  listenOcr?(handler: (event: OcrHostEvent) => void): () => void
  listenAppActive?(handler: () => void): () => void
  createClock?(run: string): Clock
}

export function desktopBridge(): Bridge | undefined {
  if (typeof window === 'undefined') return
  const host = (window as Window & {webkit?: {messageHandlers?:{typex?:{postMessage(message:Command):Promise<Reply & {error?:string}>}}}}).webkit?.messageHandlers?.typex
  if (!host) return
  return {
    async call(command) {
      try {
        const reply = await host.postMessage(command)
        if (reply.error) {
          const code = reply.error
          throw new AdapterError(Object.hasOwn(errors, code) ? code as keyof typeof errors : 'transport')
        }
        return reply
      } catch(error) {
        throw error instanceof AdapterError ? error : new AdapterError('transport')
      }
    },
    listen(handler) {
      function receive(event:Event) {
        const data = (event as CustomEvent).detail
        if (data && (['begin','pause','resume','stop'].includes(data.action) || Object.hasOwn(errors,data.action))) {
          handler(data.run, data.action)
        }
      }
      window.addEventListener('typex-control',receive)
      return ()=>window.removeEventListener('typex-control',receive)
    },
    listenOcr(handler) {
      function receive(event: Event) {
        const data = (event as CustomEvent<OcrHostEvent>).detail
        if (data && typeof data.kind === 'string') {
          handler(data)
        }
      }
      window.addEventListener('typex-ocr', receive)
      return () => window.removeEventListener('typex-ocr', receive)
    },
    listenAppActive(handler) {
      window.addEventListener('typex-app-active', handler)
      return () => window.removeEventListener('typex-app-active', handler)
    },
    createClock(run) {
      let nextId = 0
      const callbacks = new Map<string, () => void>()
      function onTimer(event: Event) {
        const detail = (event as CustomEvent<{ run?: string; id?: string }>).detail
        if (!detail || detail.run !== run || typeof detail.id !== 'string') return
        const fn = callbacks.get(detail.id)
        if (!fn) return
        callbacks.delete(detail.id)
        if (callbacks.size === 0) window.removeEventListener('typex-timer', onTimer)
        fn()
      }
      return {
        now: () => performance.now(),
        schedule(callback, ms) {
          const id = String(++nextId)
          if (callbacks.size === 0) window.addEventListener('typex-timer', onTimer)
          callbacks.set(id, callback)
          void host.postMessage({ op: 'schedule', run, id, ms: Math.max(1, Math.ceil(ms)) }).catch(() => {})
          return () => {
            if (!callbacks.delete(id)) return
            if (callbacks.size === 0) window.removeEventListener('typex-timer', onTimer)
            void host.postMessage({ op: 'unschedule', id }).catch(() => {})
          }
        },
      }
    },
  }
}
