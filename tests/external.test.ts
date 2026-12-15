import test from 'node:test'
import assert from 'node:assert/strict'
import { startTyping, type Clock, type TypingController } from '../src/engine/controller.ts'
import { timedSlots } from '../src/engine/scheduler.ts'
import { passageWindow, type Measurement } from '../src/engine/session.ts'
import { AdapterError, type Control, type TargetApp } from '../src/modes/external/connection.ts'
import { MacAdapter } from '../src/modes/external/macos/adapter.ts'
import type { Bridge } from '../src/modes/external/macos/bridge.ts'

function fakeClock() {
  let time = 0
  let callback: (() => void) | undefined
  const clock: Clock = {
    now: () => time,
    schedule(fn) {
      callback = fn
      return () => {
        callback = undefined
      }
    },
  }
  return {
    clock,
    jump(ms: number) {
      time += ms
    },
    async advance(ms: number) {
      time += ms
      const fn = callback
      callback = undefined
      await fn?.()
    },
  }
}

function mockBridge(options?: {
  granted?: boolean
  targets?: TargetApp[]
  onWrite?: (text: string, run: string) => Promise<string> | string
}) {
  let granted = options?.granted ?? true
  const targets = options?.targets ?? [
    { id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true },
  ]
  const calls: Array<Record<string, unknown>> = []
  const listeners = new Set<(token: string, event: Control) => void>()

  const bridge: Bridge = {
    async call(command) {
      calls.push(command as Record<string, unknown>)
      if (command.op === 'inspect' || command.op === 'requestPermission') return { granted, targets }
      if (command.op === 'write') {
        const confirmed = options?.onWrite
          ? await options.onWrite(command.text, command.run)
          : command.text
        return { confirmed }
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
    setGranted(next: boolean) {
      granted = next
    },
    emit(token: string, event: Control) {
      for (const listener of [...listeners]) listener(token, event)
    },
    listenerCount: () => listeners.size,
  }
}

test('initialize reports unavailable without bridge, denied when untrusted, and granted with targets', async () => {
  const noHost = new MacAdapter(undefined)
  assert.deepEqual(await noHost.initialize(), { permission: 'unavailable', targets: [] })

  const deniedMock = mockBridge({ granted: false })
  const deniedAdapter = new MacAdapter(deniedMock.bridge)
  const deniedInfo = await deniedAdapter.initialize()
  assert.equal(deniedInfo.permission, 'denied')
  assert.equal(deniedInfo.targets.length, 1)

  deniedMock.setGranted(true)
  assert.equal(await deniedAdapter.checkPermissions(), 'granted')
  assert.equal((await deniedAdapter.requestPermission()).permission, 'granted')
})

test('connect rejects permission denial and unavailable targets before connecting', async () => {
  const denied = new MacAdapter(mockBridge({ granted: false }).bridge)
  await assert.rejects(
    () => denied.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'permission',
  )

  const unavailable = new MacAdapter(
    mockBridge({
      granted: true,
      targets: [{ id: 'local.typex.testpad', name: 'TypeX Test Pad', available: false }],
    }).bridge,
  )
  await assert.rejects(
    () => unavailable.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'unavailable',
  )

  const ok = new MacAdapter(mockBridge({ granted: true }).bridge)
  const target = await ok.connect('local.typex.testpad')
  assert.equal(target.id, 'local.typex.testpad')
  await assert.rejects(
    () => ok.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'unauthorized',
  )
  await ok.disconnect()
})

test('typing clock starts only after Begin event and normal completion cancels cleanly', async () => {
  const mock = mockBridge()
  const adapter = new MacAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const timer = fakeClock()
  const updates: Measurement[] = []
  let controller: TypingController | null = null

  await adapter.arm('ab', true, (event) => {
    if (event === 'begin') {
      controller = startTyping(
        'ab',
        60,
        { deliver: (text, signal) => adapter.deliverText(text, signal).then((r) => r.confirmed) },
        (m) => {
          updates.push(m)
          if (m.status === 'completed') adapter.cancel()
        },
        timer.clock,
      )
    }
  })

  const armCall = mock.calls.find((c) => c.op === 'arm')!
  const runToken = String(armCall.run)
  timer.jump(5000)
  assert.equal(controller, null)
  assert.equal(mock.calls.filter((c) => c.op === 'write').length, 0)

  mock.emit(runToken, 'begin')
  await timer.advance(200)
  await timer.advance(200)

  const last = updates.at(-1)!
  assert.equal(last.status, 'completed')
  assert.equal(last.elapsedMs, 400)
  assert.equal(last.wpm, 60)
  assert.equal(adapter.getDeliveryStatus().confirmed, 2)
  assert.equal(mock.listenerCount(), 0)
  assert.ok(mock.calls.some((c) => c.op === 'cancel' && c.run === runToken))

  await adapter.arm('cd', true, () => {})
  assert.equal(mock.calls.filter((c) => c.op === 'arm').length, 2)
})

test('pause waits for an in-flight write to drain before pausing adapter and native host', async () => {
  let resolveWrite!: (value: string) => void
  const mock = mockBridge({
    onWrite: () =>
      new Promise<string>((resolve) => {
        resolveWrite = resolve
      }),
  })
  const adapter = new MacAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const timer = fakeClock()
  const updates: Measurement[] = []
  let controller: TypingController | null = null

  await adapter.arm('ab', true, (event) => {
    if (event === 'begin') {
      controller = startTyping(
        'ab',
        60,
        { deliver: (text, signal) => adapter.deliverText(text, signal).then((r) => r.confirmed) },
        (m) => {
          updates.push(m)
          if (m.status === 'paused') void adapter.pause()
          if (m.status === 'completed') adapter.cancel()
        },
        timer.clock,
      )
    } else if (event === 'pause') {
      controller?.pause()
    } else if (event === 'resume') {
      controller?.resume()
    }
  })

  const runToken = String(mock.calls.find((c) => c.op === 'arm')!.run)
  mock.emit(runToken, 'begin')

  const inFlight = timer.advance(200)
  mock.emit(runToken, 'pause')
  const directPause = adapter.pause()

  assert.equal(mock.calls.some((c) => c.op === 'pause'), false)
  await assert.rejects(
    () => adapter.deliverText('x', new AbortController().signal),
    (err: unknown) => err instanceof AdapterError && err.code === 'unauthorized',
  )

  timer.jump(15)
  resolveWrite('a')
  await inFlight
  await directPause

  assert.equal(updates.at(-1)?.status, 'paused')
  assert.equal(updates.at(-1)?.delivered, 1)
  assert.equal(mock.calls.filter((c) => c.op === 'pause').length, 1)
  assert.equal(adapter.getDeliveryStatus().confirmed, 1)

  timer.jump(3000)
  mock.emit(runToken, 'resume')
  const secondWrite = timer.advance(185)
  resolveWrite('b')
  await secondWrite

  assert.equal(updates.at(-1)?.status, 'completed')
  assert.equal(updates.at(-1)?.delivered, 2)
  assert.equal(updates.at(-1)?.elapsedMs, 400)
})

test('timed passage authorization wraps sample across all scheduled slots', async () => {
  const written: string[] = []
  let armedText = ''
  const mock = mockBridge({
    onWrite: (text) => {
      assert.ok(armedText.startsWith(text))
      armedText = armedText.slice(text.length)
      written.push(text)
      return text
    },
  })
  const adapter = new MacAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const sample = 'ab '
  const wpm = 60
  const durationMs = 1000
  const slots = timedSlots(wpm, durationMs)
  const expected = passageWindow(Array.from(sample), 0, slots)
  armedText = expected

  const timer = fakeClock()
  let final!: Measurement
  await adapter.arm(expected, true, (event) => {
    if (event === 'begin') {
      startTyping(
        sample,
        wpm,
        { deliver: (text, signal) => adapter.deliverText(text, signal).then((r) => r.confirmed) },
        (m) => {
          final = m
          if (m.status === 'completed') adapter.cancel()
        },
        timer.clock,
        durationMs,
      )
    }
  })

  const runToken = String(mock.calls.find((c) => c.op === 'arm')!.run)
  mock.emit(runToken, 'begin')
  await timer.advance(100)
  for (let i = 0; i < slots; i++) await timer.advance(200)
  await timer.advance(100)

  assert.equal(final.status, 'completed')
  assert.equal(written.join(''), expected)
  assert.equal(armedText, '')
  assert.equal(final.delivered, 5)
})

test('cancellation during in-flight delivery aborts and ignores late confirmation', async () => {
  let resolveWrite!: (value: string) => void
  const mock = mockBridge({
    onWrite: () =>
      new Promise<string>((resolve) => {
        resolveWrite = resolve
      }),
  })
  const adapter = new MacAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const timer = fakeClock()
  const updates: Measurement[] = []
  let controller: TypingController | null = null

  await adapter.arm('abc', true, (event) => {
    if (event === 'begin') {
      controller = startTyping(
        'abc',
        60,
        { deliver: (text, signal) => adapter.deliverText(text, signal).then((r) => r.confirmed) },
        (m) => updates.push(m),
        timer.clock,
      )
    }
  })

  const runToken = String(mock.calls.find((c) => c.op === 'arm')!.run)
  mock.emit(runToken, 'begin')
  const pending = timer.advance(200)

  controller!.stop()
  resolveWrite('a')
  await pending

  assert.equal(updates.at(-1)?.status, 'stopped')
  assert.equal(updates.at(-1)?.delivered, 0)
  assert.equal(adapter.getDeliveryStatus().confirmed, 0)
  assert.ok(mock.calls.some((c) => c.op === 'cancel' && c.run === runToken))
})

test('focus loss and unconfirmed readback halt run cleanly and record failure status', async () => {
  const mock = mockBridge({
    onWrite: () => 'wrong',
  })
  const adapter = new MacAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const timer = fakeClock()
  const events: Control[] = []
  let final!: Measurement
  let controller: TypingController | null = null

  await adapter.arm('abc', true, (event) => {
    events.push(event)
    if (event === 'begin') {
      controller = startTyping(
        'abc',
        60,
        { deliver: (text, signal) => adapter.deliverText(text, signal).then((r) => r.confirmed) },
        (m) => {
          final = m
        },
        timer.clock,
      )
    } else if (event === 'focus') {
      controller?.stop()
    }
  })

  const runToken = String(mock.calls.find((c) => c.op === 'arm')!.run)
  mock.emit(runToken, 'begin')
  await timer.advance(200)

  assert.equal(final.status, 'failed')
  assert.equal(adapter.getDeliveryStatus().lastError, 'unconfirmed')
  assert.equal(adapter.getDeliveryStatus().failed, 1)
  assert.equal(mock.listenerCount(), 0)

  await adapter.arm('xyz', true, (event) => {
    events.push(event)
    if (event === 'focus') controller?.stop()
  })
  const runToken2 = String(mock.calls.filter((c) => c.op === 'arm').at(-1)!.run)
  mock.emit(runToken2, 'focus')
  assert.equal(events.at(-1), 'focus')
  assert.equal(adapter.getDeliveryStatus().lastError, 'focus')
  assert.equal(mock.listenerCount(), 0)
})
