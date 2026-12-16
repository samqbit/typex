import test from 'node:test'
import assert from 'node:assert/strict'
import { desktopBridge, type Bridge, type Command } from '../src/modes/external/macos/bridge.ts'
import {
  formatPermissionState,
  inspectNativePermissions,
  openPermissionSystemSettings,
  requestAccessibilityPermission,
  requestPostEventPermission,
  requestScreenRecordingPermission,
} from '../src/settings/permissions.ts'

test('inspectNativePermissions returns unavailable states when native host is missing or failing', async () => {
  const missing = await inspectNativePermissions(undefined)
  assert.equal(missing.nativeHost, 'unavailable')
  assert.equal(missing.accessibility, 'unavailable')
  assert.equal(missing.postEvent, 'unavailable')
  assert.equal(missing.screenRecording, 'unavailable')
  assert.equal(missing.targetConnection.status, 'unavailable')
  assert.equal(formatPermissionState(missing.accessibility), 'Unavailable / Unknown')

  const failingBridge: Bridge = {
    async call() {
      throw new Error('transport down')
    },
    listen: () => () => {},
  }
  const errored = await inspectNativePermissions(failingBridge)
  assert.equal(errored.nativeHost, 'unavailable')
  assert.equal(errored.accessibility, 'unavailable')
  assert.equal(errored.postEvent, 'unavailable')
  assert.equal(errored.screenRecording, 'unavailable')
  assert.equal(errored.targetConnection.status, 'unavailable')
})

test('separates Accessibility, PostEvent, Screen Recording, and live target connection across transitions', async () => {
  let state = {
    ax: false,
    postEvent: false,
    screen: false,
    connectedTarget: null as null | { id: string; name: string; available: boolean; mode?: string },
    failTransport: false,
  }
  const sentOps: Command[] = []

  const bridge: Bridge = {
    async call(cmd) {
      sentOps.push(cmd)
      if (state.failTransport) {
        throw new Error('host disconnected')
      }
      if (cmd.op === 'cgeventInspect') {
        return {
          granted: state.ax,
          postEventGranted: state.postEvent,
          layoutSupported: true,
          targets: [],
          connectedTarget: state.connectedTarget,
        }
      }
      if (cmd.op === 'ocrStatus') {
        return {
          granted: state.ax,
          screenPermission: state.screen,
          targets: [],
        }
      }
      if (cmd.op === 'requestPermission') {
        state.ax = true
        return { granted: true }
      }
      if (cmd.op === 'cgeventRequestPermission') {
        state.postEvent = true
        return { postEventGranted: true, granted: state.ax }
      }
      if (cmd.op === 'ocrRequestPermission') {
        state.screen = true
        return { screenPermission: true, granted: state.ax }
      }
      if (cmd.op === 'openSystemSettings') {
        return { opened: true }
      }
      return {}
    },
    listen: () => () => {},
  }

  // 1 & 2: Both AX and PostEvent denied initially
  const initial = await inspectNativePermissions(bridge)
  assert.equal(initial.nativeHost, 'available')
  assert.equal(initial.accessibility, 'not_granted')
  assert.equal(initial.postEvent, 'not_granted')
  assert.equal(initial.screenRecording, 'not_granted')
  assert.equal(initial.targetConnection.status, 'disconnected')
  assert.equal(formatPermissionState(initial.accessibility), 'Not granted')

  // 3 & 4: Accessibility granted alone MUST NOT mark PostEvent as granted
  const afterAx = await requestAccessibilityPermission(bridge)
  assert.equal(afterAx.diagnostics.accessibility, 'granted')
  assert.equal(afterAx.diagnostics.postEvent, 'not_granted')
  assert.equal(formatPermissionState(afterAx.diagnostics.accessibility), 'Granted')

  // Request PostEvent & connect a target live
  state.connectedTarget = {
    id: 'local.typex.testpad',
    name: 'TypeX Test Pad',
    available: true,
    mode: 'external',
  }
  const afterPost = await requestPostEventPermission(bridge)
  assert.equal(afterPost.diagnostics.postEvent, 'granted')
  assert.equal(afterPost.diagnostics.targetConnection.status, 'connected')
  assert.equal(afterPost.diagnostics.targetConnection.targetName, 'TypeX Test Pad')

  // Screen Recording independent check
  const afterScreen = await requestScreenRecordingPermission(bridge)
  assert.equal(afterScreen.diagnostics.screenRecording, 'granted')

  // Open System Settings command routes exact privacy section
  const opened = await openPermissionSystemSettings('accessibility', bridge)
  assert.equal(opened.opened, true)
  assert.deepEqual(
    sentOps.find((c) => c.op === 'openSystemSettings'),
    { op: 'openSystemSettings', section: 'accessibility' },
  )

  // 6: Permission revoked while TypeX is running must update immediately (never stale)
  state.ax = false
  state.connectedTarget = null
  const revoked = await inspectNativePermissions(bridge)
  assert.equal(revoked.accessibility, 'not_granted')
  assert.equal(revoked.postEvent, 'granted')
  assert.equal(revoked.targetConnection.status, 'disconnected')

  // 5: Host transport failure drops all cached grants back to unavailable
  state.failTransport = true
  const dropped = await inspectNativePermissions(bridge)
  assert.equal(dropped.nativeHost, 'unavailable')
  assert.equal(dropped.accessibility, 'unavailable')
  assert.equal(dropped.postEvent, 'unavailable')
  assert.equal(dropped.screenRecording, 'unavailable')
})

test('desktopBridge exposes listenAppActive and handles missing webkit gracefully', () => {
  const prevWindow = (globalThis as { window?: unknown }).window
  const listeners = new Map<string, Set<() => void>>()
  ;(globalThis as { window?: unknown }).window = {
    webkit: {
      messageHandlers: {
        typex: {
          async postMessage() {
            return {}
          },
        },
      },
    },
    addEventListener(name: string, fn: () => void) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name)!.add(fn)
    },
    removeEventListener(name: string, fn: () => void) {
      listeners.get(name)?.delete(fn)
    },
  }

  try {
    const bridge = desktopBridge()
    assert.ok(bridge?.listenAppActive)
    let foregroundCalls = 0
    const unlisten = bridge.listenAppActive!(() => {
      foregroundCalls++
    })
    for (const fn of listeners.get('typex-app-active') ?? []) fn()
    assert.equal(foregroundCalls, 1)
    unlisten()
    assert.equal(listeners.get('typex-app-active')?.size ?? 0, 0)
  } finally {
    ;(globalThis as { window?: unknown }).window = prevWindow
  }
})
