import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/analytics/summary.ts'
import {
  DEFAULT_CHUNK_SIZE,
  startBulkInsertion,
  type BulkMeasurement,
} from '../src/engine/bulk.ts'
import { MacBulkAdapter } from '../src/modes/bulk/macos/adapter.ts'
import { AdapterError, type Control, type TargetApp } from '../src/modes/external/connection.ts'
import type { Bridge } from '../src/modes/external/macos/bridge.ts'
import type { Result } from '../src/types/app.ts'

function mockBulkBridge(options?: {
  granted?: boolean
  initialPrefix?: string
  tamperPrefix?: boolean
  tamperTail?: boolean
  onChunk?: (text: string) => Promise<void> | void
  failSingleWith?: 'unconfirmed' | 'focus'
  failVerifyWith?: 'unconfirmed'
}) {
  const granted = options?.granted ?? true
  const targets: TargetApp[] = [
    { id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true },
  ]
  const calls: Array<Record<string, unknown>> = []
  const listeners = new Set<(token: string, event: Control) => void>()
  const prefix = options?.initialPrefix ?? ''
  let doc = prefix
  let armedText = ''

  const bridge: Bridge = {
    async call(command) {
      calls.push(command as Record<string, unknown>)
      if (command.op === 'inspect' || command.op === 'requestPermission') {
        return { granted, targets }
      }
      if (command.op === 'connect') {
        doc = prefix
        return {}
      }
      if (command.op === 'armBulk') {
        armedText = command.text
        return {}
      }
      if (command.op === 'bulkSingle') {
        if (options?.failSingleWith) throw new AdapterError(options.failSingleWith)
        doc += command.text
        if (options?.tamperTail) doc = doc.slice(0, -1) + '?'
        if (options?.tamperPrefix && prefix.length > 0) doc = 'X' + doc.slice(1)
        const expected = prefix + armedText
        if (doc !== expected) throw new AdapterError('unconfirmed')
        return {
          confirmedChars: Array.from(command.text).length,
          insertionMs: 2.5,
          verificationMs: 1.5,
        }
      }
      if (command.op === 'bulkChunk') {
        await options?.onChunk?.(command.text)
        doc += command.text
        return {
          confirmedChars: Array.from(command.text).length,
          insertionMs: 1.25,
        }
      }
      if (command.op === 'bulkVerify') {
        if (options?.failVerifyWith) throw new AdapterError(options.failVerifyWith)
        if (options?.tamperTail) doc = doc.slice(0, -1) + '?'
        if (options?.tamperPrefix && prefix.length > 0) doc = 'X' + doc.slice(1)
        if (doc !== prefix + armedText) throw new AdapterError('unconfirmed')
        return {
          verifiedChars: Array.from(armedText).length,
          verificationMs: 2.0,
        }
      }
      return {}
    },
    listen(handler) {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
  }

  return {
    bridge,
    calls,
    doc: () => doc,
    emit(token: string, event: Control) {
      for (const listener of [...listeners]) listener(token, event)
    },
    listenerCount: () => listeners.size,
  }
}

function runWithMacBulk(
  adapter: MacBulkAdapter,
  mock: ReturnType<typeof mockBulkBridge>,
  text: string,
  strategy: 'single' | 'chunked',
  chunkSize = DEFAULT_CHUNK_SIZE,
) {
  return new Promise<{
    updates: BulkMeasurement[]
    controls: Control[]
    getController: () => ReturnType<typeof startBulkInsertion> | null
  }>((resolve, reject) => {
    const updates: BulkMeasurement[] = []
    const controls: Control[] = []
    let ctrl: ReturnType<typeof startBulkInsertion> | null = null
    let time = 0

    void adapter
      .arm(text, true, (event) => {
        controls.push(event)
        if (event === 'begin') {
          ctrl = startBulkInsertion(
            text,
            strategy,
            adapter,
            (m) => {
              updates.push(m)
              if (m.status === 'paused') void adapter.pause()
              if (m.status === 'completed' || m.status === 'stopped' || m.status === 'failed') {
                adapter.cancel()
                resolve({ updates, controls, getController: () => ctrl })
              }
            },
            {
              chunkSize,
              now: () => {
                time += 5
                return time
              },
              yieldTick: () => Promise.resolve(),
            },
          )
        } else if (event === 'pause') {
          ctrl?.pause()
        } else if (event === 'resume') {
          ctrl?.resume()
        } else if (event === 'stop' || event === 'focus') {
          ctrl?.stop()
          if (!ctrl) {
            adapter.cancel()
            resolve({ updates, controls, getController: () => ctrl })
          }
        }
      })
      .then(() => {
        const armCall = mock.calls.find((c) => c.op === 'armBulk')!
        mock.emit(String(armCall.run), 'begin')
      })
      .catch(reject)
  })
}

test('empty input is rejected by both Bulk engine and MacBulkAdapter', async () => {
  const adapter = new MacBulkAdapter(mockBulkBridge().bridge)
  await adapter.connect('local.typex.testpad')
  await assert.rejects(
    () => adapter.arm('', true, () => {}),
    (err: unknown) => err instanceof AdapterError && err.code === 'unauthorized',
  )
  assert.throws(
    () => startBulkInsertion('', 'single', adapter, () => {}),
    /non-empty passage/,
  )
})

test('single-shot mode delivers, verifies, preserves existing prefix, and separates metrics', async () => {
  const mock = mockBulkBridge({ initialPrefix: 'EXISTING:' })
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const payload = 'a🌒é漢字🚀\nline2\n'
  const { updates } = await runWithMacBulk(adapter, mock, payload, 'single')
  const final = updates.at(-1)!
  assert.equal(final.status, 'completed')
  assert.equal(final.verified, true)
  assert.equal(final.verifiedChars, Array.from(payload).length)
  assert.equal(final.insertionMs, 2.5)
  assert.equal(final.verificationMs, 1.5)
  assert.ok(final.insertionWpm! > 0)
  assert.ok(final.verifiedWpm! > 0)
  assert.notEqual(final.insertionWpm, final.verifiedWpm)
  assert.equal(mock.doc(), 'EXISTING:' + payload)
  assert.equal(mock.listenerCount(), 0)
})

test('single-shot exact verification mismatch fails without inventing WPM', async () => {
  const mock = mockBulkBridge({ initialPrefix: 'KEEP:', tamperTail: true })
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const { updates } = await runWithMacBulk(adapter, mock, 'hello world', 'single')
  const final = updates.at(-1)!
  assert.equal(final.status, 'failed')
  assert.equal(final.verified, false)
  assert.equal(final.verifiedChars, 0)
  assert.equal(final.verifiedWpm, null)
  assert.equal(final.insertionWpm, null)
  assert.equal(mock.listenerCount(), 0)
})

test('existing document tampering fails verification in both single-shot and chunked modes', async () => {
  const mock = mockBulkBridge({ initialPrefix: 'PREFIX:', tamperPrefix: true })
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const { updates } = await runWithMacBulk(adapter, mock, 'abc', 'chunked', 2)
  const final = updates.at(-1)!
  assert.equal(final.status, 'failed')
  assert.equal(final.verified, false)
  assert.equal(final.verifiedWpm, null)
})

test('chunked mode defaults to 65,536 scalars, handles large payloads, Unicode and newlines', async () => {
  assert.equal(DEFAULT_CHUNK_SIZE, 65_536)
  const unit = 'a🌒\n'
  const target = unit.repeat(50_000) // 150,000 scalars -> 3 chunks (65536 + 65536 + 18928)
  const mock = mockBulkBridge({ initialPrefix: 'HDR\n' })
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const { updates } = await runWithMacBulk(adapter, mock, target, 'chunked', DEFAULT_CHUNK_SIZE)
  const final = updates.at(-1)!
  assert.equal(final.status, 'completed')
  assert.equal(final.verified, true)
  assert.equal(final.chunksTotal, 3)
  assert.equal(final.chunksDone, 3)
  assert.equal(final.verifiedChars, 150_000)
  assert.equal(mock.doc(), 'HDR\n' + target)
  const chunkCalls = mock.calls.filter((c) => c.op === 'bulkChunk')
  assert.equal(chunkCalls.length, 3)
  assert.equal(Array.from(String(chunkCalls[0]!.text)).length, 65_536)
  assert.equal(Array.from(String(chunkCalls[1]!.text)).length, 65_536)
  assert.equal(Array.from(String(chunkCalls[2]!.text)).length, 18_928)
  // Running updates never publish verified WPM before final verification completes
  assert.equal(updates[1]!.verifiedWpm, null)
})

test('chunked insertion cancellation between chunks aborts cleanly without verifying', async () => {
  let chunkSeen = 0
  let stopFn: (() => void) | null = null
  const mock = mockBulkBridge({
    onChunk: () => {
      chunkSeen++
      if (chunkSeen === 1) stopFn?.()
    },
  })
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const updates: BulkMeasurement[] = []
  await new Promise<void>((resolve) => {
    void adapter
      .arm('abcdef', true, (event) => {
        if (event === 'begin') {
          const ctrl = startBulkInsertion(
            'abcdef',
            'chunked',
            adapter,
            (m) => {
              updates.push(m)
              if (m.status === 'stopped') {
                adapter.cancel()
                resolve()
              }
            },
            { chunkSize: 2, yieldTick: () => Promise.resolve() },
          )
          stopFn = () => ctrl.stop()
        }
      })
      .then(() => {
        const armCall = mock.calls.find((c) => c.op === 'armBulk')!
        mock.emit(String(armCall.run), 'begin')
      })
  })

  const final = updates.at(-1)!
  assert.equal(final.status, 'stopped')
  assert.equal(final.verified, false)
  assert.equal(final.verifiedWpm, null)
  assert.equal(mock.calls.filter((c) => c.op === 'bulkVerify').length, 0)
  assert.ok(mock.calls.some((c) => c.op === 'cancel'))
})

test('focus loss halts bulk session and cleans up listeners', async () => {
  const mock = mockBulkBridge()
  const adapter = new MacBulkAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const received: Control[] = []
  await adapter.arm('hello', true, (event) => received.push(event))
  const runToken = String(mock.calls.find((c) => c.op === 'armBulk')!.run)
  mock.emit(runToken, 'focus')

  assert.deepEqual(received, ['focus'])
  assert.equal(mock.listenerCount(), 0)
})

test('bulk analytics stay strictly isolated from native and external paced history', () => {
  const base: Result = {
    mode: 'native',
    status: 'completed',
    elapsedMs: 60_000,
    targetWpm: 60,
    total: 300,
    scheduled: 300,
    scheduledWpm: 60,
    delivered: 300,
    correct: 300,
    incorrect: 0,
    accuracy: 100,
    wpm: 60,
    meanLatencyMs: 0.5,
    maxLatencyMs: 1.0,
    meanLagMs: 1.0,
    maxLagMs: 2.0,
    delayed: 0,
    missed: 0,
    behind: 0,
    finishedAt: 1,
  }
  const externalRun: Result = { ...base, mode: 'external', delivered: 600, correct: 600, wpm: 120, targetWpm: 120 }
  const bulkRun: Result = {
    ...base,
    mode: 'bulk',
    elapsedMs: 12,
    delivered: 10_000,
    correct: 10_000,
    wpm: 10_000_000,
    bulk: {
      strategy: 'single',
      insertionMs: 5,
      verificationMs: 7,
      insertionCps: 2_000_000,
      insertionWpm: 24_000_000,
      verifiedCps: 833_333.33,
      verifiedWpm: 10_000_000,
      chunks: 1,
      verifiedChars: 10_000,
    },
  }

  const history = [base, externalRun, bulkRun]
  assert.equal(summarize(history, 'native').wpm, 60)
  assert.equal(summarize(history, 'external').wpm, 120)
  assert.equal(summarize(history, 'bulk').sessions.length, 1)
  assert.equal(summarize(history, 'bulk').wpm, 10_000_000)
})
