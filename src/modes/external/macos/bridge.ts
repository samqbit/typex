import type { Clock } from '../../../engine/controller.ts'
import { AdapterError, errors, type Control, type TargetApp } from '../connection.ts'

type Command =
  | {op: 'inspect' | 'requestPermission' | 'disconnect'}
  | {op: 'connect'; id: string}
  | {op: 'arm' | 'armBulk'; text: string; authorized: true; run: string}
  | {op: 'armHuman'; text: string; authorized: true; correctionEnabled: boolean; run: string}
  | {op: 'write' | 'bulkSingle' | 'bulkChunk' | 'humanInsert'; text: string; run: string}
  | {op: 'humanDelete'; countScalars: number; expectedSuffix: string; run: string}
  | {op: 'humanVerify'; expectedTail: string; run: string}
  | {op: 'bulkVerify'; run: string}
  | {op: 'pause' | 'resume' | 'cancel'; run: string}
  | {op: 'schedule'; run: string; id: string; ms: number}
  | {op: 'unschedule'; id: string}

interface Reply {
  targets?: TargetApp[]
  granted?: boolean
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
  createClock?(run: string): Clock
}

export function desktopBridge(): Bridge | undefined {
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
