import type { Clock } from '../../../engine/controller.ts'
import type { NativeCgDispatchTelemetry } from '../../../engine/cgevent.ts'
import type { KeyboardInputEngine } from '../../../engine/keyboard.ts'
import type { OcrHostEvent, OcrSourceInfo } from '../../../engine/ocr/types.ts'
import { AdapterError, type Control, type TargetApp } from '../../external/connection.ts'
import type { Bridge, TransportKind } from '../../external/macos/bridge.ts'
import { SharedKeyboardTransport } from '../../shared/keyboardTransport.ts'
import type {
  LiveOcrAvailability,
  LiveOcrHostAdapter,
  PickedRegion,
  StartCaptureOptions,
} from '../connection.ts'

export class MacLiveOcrAdapter implements LiveOcrHostAdapter {
  private bridge?: Bridge
  private readonly engine: KeyboardInputEngine
  private disposed = false

  constructor(bridge?: Bridge, transport?: TransportKind, engine?: KeyboardInputEngine) {
    this.bridge = bridge
    this.engine = engine ?? new SharedKeyboardTransport({ bridge, transport, inspectOp: 'ocrStatus' })
  }

  private get host(): Bridge {
    if (this.disposed) throw new AdapterError('cancelled')
    if (!this.bridge) throw new AdapterError('transport')
    return this.bridge
  }

  setTransport(transport: TransportKind): void {
    this.engine.setTransport(transport)
  }

  getTransport(): TransportKind {
    return this.engine.transport
  }

  async initialize(): Promise<LiveOcrAvailability> {
    if (!this.bridge) {
      return { permission: 'unavailable', screenPermission: 'unavailable', targets: [] }
    }
    const info = await this.host.call({ op: 'ocrStatus' })
    if (!info.targets || typeof info.granted !== 'boolean' || typeof info.screenPermission !== 'boolean') {
      throw new AdapterError('transport')
    }
    const targets =
      this.engine.transport === 'cgevent'
        ? info.targets.map((target) => ({ ...target, supportsCorrection: true }))
        : info.targets
    return {
      permission: info.granted ? 'granted' : 'denied',
      screenPermission: info.screenPermission ? 'granted' : 'denied',
      targets,
    }
  }

  async requestAxPermission(): Promise<LiveOcrAvailability> {
    if (!this.bridge) {
      return { permission: 'unavailable', screenPermission: 'unavailable', targets: [] }
    }
    await this.host.call({ op: 'requestPermission' })
    return this.initialize()
  }

  async requestScreenPermission(): Promise<LiveOcrAvailability> {
    if (!this.bridge) {
      return { permission: 'unavailable', screenPermission: 'unavailable', targets: [] }
    }
    await this.host.call({ op: 'ocrRequestPermission' })
    return this.initialize()
  }

  async listSources(): Promise<OcrSourceInfo[]> {
    const res = await this.host.call({ op: 'ocrListSources' })
    return res.sources ?? []
  }

  async pickRegion(): Promise<PickedRegion> {
    const res = await this.host.call({ op: 'ocrPickRegion' })
    return {
      cancelled: res.cancelled !== false,
      displayId: res.displayId,
      region: res.region,
    }
  }

  async startCapture(options: StartCaptureOptions) {
    const res = await this.host.call({ op: 'ocrStartCapture', ...options })
    return {
      capturing: res.capturing === true,
      paused: res.paused === true,
      sourceId: res.sourceId ?? options.sourceKind,
      sourceLabel: res.sourceLabel ?? options.sourceKind,
    }
  }

  async pauseCapture(): Promise<void> {
    await this.host.call({ op: 'ocrPauseCapture' })
  }

  async resumeCapture(): Promise<void> {
    await this.host.call({ op: 'ocrResumeCapture' })
  }

  async stopCapture(): Promise<void> {
    await this.bridge?.call({ op: 'ocrStopCapture' }).catch(() => {})
  }

  listenOcr(handler: (event: OcrHostEvent) => void): () => void {
    if (!this.bridge?.listenOcr) return () => {}
    return this.bridge.listenOcr(handler)
  }

  async connectTarget(id: string): Promise<TargetApp> {
    return this.engine.connect(id)
  }

  async disconnectTarget(): Promise<void> {
    this.engine.disconnect()
  }

  async armDelivery(
    authorized: boolean,
    typingMode: 'external' | 'human',
    correctionEnabled: boolean,
    control: (event: Control) => void,
  ): Promise<void> {
    return this.engine.arm(
      { mode: 'ocr', authorized, typingMode, correctionEnabled },
      control,
    )
  }

  async pauseDelivery(): Promise<void> {
    return this.engine.pause()
  }

  async resumeDelivery(): Promise<void> {
    return this.engine.resume()
  }

  async authorizeSegment(text: string): Promise<void> {
    if (!text) throw new AdapterError('unauthorized')
    await this.engine.authorizeSegment(text)
  }

  async commitSegment(): Promise<void> {
    await this.engine.commitSegment()
  }

  async deliverPaced(text: string, signal: AbortSignal): Promise<string> {
    if (!text) throw new AdapterError('unauthorized')
    const receipt = await this.engine.typeText(text, signal)
    return receipt.confirmed
  }

  async humanInsert(text: string, signal: AbortSignal): Promise<string> {
    if (!text) throw new AdapterError('unauthorized')
    const receipt = await this.engine.typeChar(text, signal)
    return receipt.confirmed
  }

  async humanDeleteBack(countScalars: number, expectedSuffix: string, signal: AbortSignal): Promise<number> {
    if (countScalars <= 0 || !expectedSuffix) throw new AdapterError('unauthorized')
    const receipt = await this.engine.deleteBack(countScalars, expectedSuffix, signal)
    return receipt.deletedChars
  }

  async humanVerifyFinal(expectedTail: string, signal: AbortSignal): Promise<string> {
    const receipt = await this.engine.verifyFinal(expectedTail, signal)
    return receipt.confirmed
  }

  getClock(): Clock | undefined {
    return this.engine.getClock()
  }

  getTelemetry(): NativeCgDispatchTelemetry | undefined {
    return this.engine.getTelemetry()
  }

  cancelDelivery(): void {
    this.engine.cancel()
  }

  async dispose(): Promise<void> {
    await this.stopCapture()
    this.disposed = true
    this.engine.dispose()
  }
}
