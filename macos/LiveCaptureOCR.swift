import AppKit
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit
import VideoToolbox
import Vision

struct OcrRectPayload {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    var dict: Payload {
        ["x": x, "y": y, "width": width, "height": height]
    }
}

struct OcrTargetSource {
    let kind: String // "display" | "window"
    let id: String
    let name: String
    let appName: String?
    let bundleId: String?
    let displayId: UInt32?
    let windowId: UInt32?
    let frame: OcrRectPayload

    var dict: Payload {
        var result: Payload = [
            "kind": kind,
            "id": id,
            "name": name,
            "frame": frame.dict,
        ]
        if let appName { result["appName"] = appName }
        if let bundleId { result["bundleId"] = bundleId }
        if let displayId { result["displayId"] = Int(displayId) }
        if let windowId { result["windowId"] = Int(windowId) }
        return result
    }
}

struct OcrCaptureConfig {
    let sourceKind: String // "display" | "window" | "region"
    let displayId: UInt32?
    let windowId: UInt32?
    let region: CGRect? // display-relative points (top-left origin)
    let fps: Double
    let includePreview: Bool
    let minConfidence: Double
    let excludeTypeX: Bool
}

enum LiveOcrEngine {
    static func recognizeCGImage(
        _ image: CGImage,
        sourceId: String,
        timestampMs: Double,
        frameSeq: Int,
        minConfidence: Double = 0.0
    ) throws -> (observations: [Payload], durationMs: Double) {
        let startNs = DispatchTime.now().uptimeNanoseconds
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        if #available(macOS 13.0, *) {
            request.automaticallyDetectsLanguage = true
        }
        request.minimumTextHeight = 0.0

        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])
        let results = request.results ?? []

        var payloads: [Payload] = []
        payloads.reserveCapacity(results.count)
        for (idx, obs) in results.enumerated() {
            guard let top = obs.topCandidates(1).first else { continue }
            let rawText = top.string
            if rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            let conf = Double(top.confidence)
            if conf < minConfidence { continue }
            // Convert Vision bottom-left normalized rect to top-left normalized [0..1]
            let box = obs.boundingBox
            let x = max(0.0, min(1.0, Double(box.minX)))
            let y = max(0.0, min(1.0, 1.0 - Double(box.maxY)))
            let width = max(0.0, min(1.0 - x, Double(box.width)))
            let height = max(0.0, min(1.0 - y, Double(box.height)))
            payloads.append([
                "id": "obs-\(frameSeq)-\(idx)",
                "frameSeq": frameSeq,
                "timestampMs": timestampMs,
                "rawText": rawText,
                "text": rawText,
                "bbox": ["x": x, "y": y, "width": width, "height": height],
                "confidence": conf,
                "sourceId": sourceId,
            ])
        }
        let durationMs = Double(DispatchTime.now().uptimeNanoseconds - startNs) / 1_000_000.0
        return (payloads, durationMs)
    }

    static func encodePreviewDataUrl(_ image: CGImage, maxWidth: Int = 460) -> String? {
        let w = image.width
        let h = image.height
        guard w > 0, h > 0 else { return nil }
        let scale = w > maxWidth ? Double(maxWidth) / Double(w) : 1.0
        let targetW = max(1, Int((Double(w) * scale).rounded()))
        let targetH = max(1, Int((Double(h) * scale).rounded()))
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: targetW,
            pixelsHigh: targetH,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        )
        guard let rep else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        NSGraphicsContext.current?.imageInterpolation = .medium
        let nsImage = NSImage(cgImage: image, size: NSSize(width: w, height: h))
        nsImage.draw(
            in: NSRect(x: 0, y: 0, width: targetW, height: targetH),
            from: NSRect(x: 0, y: 0, width: w, height: h),
            operation: .copy,
            fraction: 1.0
        )
        NSGraphicsContext.restoreGraphicsState()
        guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.65]) else {
            return nil
        }
        return "data:image/jpeg;base64," + jpegData.base64EncodedString()
    }
}

private final class FlippedSelectionView: NSView {
    var startPoint: NSPoint?
    var currentPoint: NSPoint?
    var onComplete: ((NSRect?) -> Void)?

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.black.withAlphaComponent(0.32).setFill()
        dirtyRect.fill()

        let hint = "Drag to select OCR capture region · Press Esc to cancel"
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 15, weight: .semibold),
            .foregroundColor: NSColor.white,
        ]
        let hintSize = hint.size(withAttributes: attrs)
        let bannerRect = NSRect(
            x: (bounds.width - hintSize.width - 28) / 2,
            y: 36,
            width: hintSize.width + 28,
            height: hintSize.height + 16
        )
        NSColor(calibratedWhite: 0.08, alpha: 0.86).setFill()
        NSBezierPath(roundedRect: bannerRect, xRadius: 8, yRadius: 8).fill()
        hint.draw(
            at: NSPoint(x: bannerRect.minX + 14, y: bannerRect.minY + 8),
            withAttributes: attrs
        )

        if let rect = selectedRect(), rect.width >= 4, rect.height >= 4 {
            NSColor.clear.setFill()
            NSBezierPath(rect: rect).fill()
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current?.compositingOperation = .copy
            NSColor(calibratedWhite: 1.0, alpha: 0.06).setFill()
            rect.fill()
            NSGraphicsContext.restoreGraphicsState()

            NSColor.systemCyan.setStroke()
            let border = NSBezierPath(rect: rect)
            border.lineWidth = 2
            border.stroke()

            let dimLabel = "\(Int(rect.width)) × \(Int(rect.height))"
            let dimAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedSystemFont(ofSize: 12, weight: .medium),
                .foregroundColor: NSColor.systemCyan,
            ]
            let pill = NSRect(x: rect.minX, y: max(8, rect.minY - 24), width: 110, height: 20)
            NSColor(calibratedWhite: 0.06, alpha: 0.88).setFill()
            NSBezierPath(roundedRect: pill, xRadius: 5, yRadius: 5).fill()
            dimLabel.draw(at: NSPoint(x: pill.minX + 8, y: pill.minY + 2), withAttributes: dimAttrs)
        }
    }

    func selectedRect() -> NSRect? {
        guard let a = startPoint, let b = currentPoint else { return nil }
        return NSRect(
            x: min(a.x, b.x),
            y: min(a.y, b.y),
            width: abs(b.x - a.x),
            height: abs(b.y - a.y)
        )
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        startPoint = p
        currentPoint = p
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        currentPoint = convert(event.locationInWindow, from: nil)
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        currentPoint = convert(event.locationInWindow, from: nil)
        let rect = selectedRect()
        if let rect, rect.width >= 16, rect.height >= 16 {
            onComplete?(rect)
        } else {
            onComplete?(nil)
        }
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { // Escape
            onComplete?(nil)
        }
    }
}

final class RegionPickerController {
    private var windows: [NSWindow] = []
    private var finished = false

    func pick(completion: @escaping (Payload) -> Void) {
        DispatchQueue.main.async { [self] in
            self.windows.removeAll()
            self.finished = false

            let screens = NSScreen.screens
            guard !screens.isEmpty else {
                completion(["cancelled": true])
                return
            }

            for screen in screens {
                let win = NSWindow(
                    contentRect: screen.frame,
                    styleMask: [.borderless],
                    backing: .buffered,
                    defer: false,
                    screen: screen
                )
                win.level = .screenSaver
                win.isOpaque = false
                win.backgroundColor = .clear
                win.ignoresMouseEvents = false
                win.hasShadow = false
                win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]

                let view = FlippedSelectionView(frame: NSRect(origin: .zero, size: screen.frame.size))
                let displayId = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? CGMainDisplayID()
                view.onComplete = { [weak self] rect in
                    guard let self, !self.finished else { return }
                    self.finished = true
                    self.dismissAll()
                    if let rect {
                        completion([
                            "cancelled": false,
                            "displayId": Int(displayId),
                            "region": [
                                "x": Double(rect.origin.x.rounded()),
                                "y": Double(rect.origin.y.rounded()),
                                "width": Double(rect.size.width.rounded()),
                                "height": Double(rect.size.height.rounded()),
                            ],
                        ])
                    } else {
                        completion(["cancelled": true])
                    }
                }
                win.contentView = view
                win.makeKeyAndOrderFront(nil)
                win.makeFirstResponder(view)
                self.windows.append(win)
            }
            NSApp.activate(ignoringOtherApps: true)
            NSCursor.crosshair.push()
        }
    }

    private func dismissAll() {
        NSCursor.pop()
        for win in windows {
            win.orderOut(nil)
        }
        windows.removeAll()
    }
}

final class LiveCaptureManager: NSObject, SCStreamOutput, SCStreamDelegate {
    private let captureQueue = DispatchQueue(label: "typex.liveocr.capture", qos: .userInitiated)
    private let ocrQueue = DispatchQueue(label: "typex.liveocr.vision", qos: .userInitiated)
    private let stateLock = NSLock()

    private var stream: SCStream?
    private var activeConfig: OcrCaptureConfig?
    private var activeSourceId: String = ""
    private var activeSourceLabel: String = ""
    private var capturePaused = false
    private var captureRunning = false
    private var ocrInFlight = false
    private var frameSeq = 0
    private var skippedStaticFrames = 0
    private var lastEvaluatedNs: UInt64 = 0
    private var lastSignature: [UInt8]?
    private var lastHeartbeatNs: UInt64 = 0

    var onEvent: ((Payload) -> Void)?

    func hasPermission() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    func requestPermission() -> Bool {
        let granted = CGRequestScreenCaptureAccess()
        if !granted,
           let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
        return granted
    }

    func listSources(completion: @escaping (Result<[OcrTargetSource], Error>) -> Void) {
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
            if let error {
                completion(.failure(error))
                return
            }
            guard let content else {
                completion(.success([]))
                return
            }

            let ownPid = ProcessInfo.processInfo.processIdentifier
            var sources: [OcrTargetSource] = []
            for (idx, display) in content.displays.enumerated() {
                sources.append(OcrTargetSource(
                    kind: "display",
                    id: "display:\(display.displayID)",
                    name: "Display \(idx + 1) (\(display.width)×\(display.height))",
                    appName: "macOS Display",
                    bundleId: nil,
                    displayId: display.displayID,
                    windowId: nil,
                    frame: OcrRectPayload(
                        x: Double(display.frame.origin.x),
                        y: Double(display.frame.origin.y),
                        width: Double(display.frame.width),
                        height: Double(display.frame.height)
                    )
                ))
            }

            for win in content.windows {
                guard win.windowLayer == 0 else { continue }
                guard let app = win.owningApplication else { continue }
                // Exclude TypeX's own windows by default so preview/panel never self-captures.
                if app.processID == ownPid { continue }
                if win.frame.width < 80 || win.frame.height < 60 { continue }
                let title = (win.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let displayTitle = title.isEmpty ? app.applicationName : "\(app.applicationName) — \(title)"
                sources.append(OcrTargetSource(
                    kind: "window",
                    id: "window:\(win.windowID)",
                    name: displayTitle,
                    appName: app.applicationName,
                    bundleId: app.bundleIdentifier,
                    displayId: nil,
                    windowId: win.windowID,
                    frame: OcrRectPayload(
                        x: Double(win.frame.origin.x),
                        y: Double(win.frame.origin.y),
                        width: Double(win.frame.width),
                        height: Double(win.frame.height)
                    )
                ))
            }
            completion(.success(sources))
        }
    }

    func startCapture(_ config: OcrCaptureConfig, completion: @escaping (Result<Payload, Error>) -> Void) {
        stopCaptureInternal(emitEvent: false)

        guard hasPermission() else {
            completion(.failure(NSError(domain: "TypeX.LiveOCR", code: 403, userInfo: [
                NSLocalizedDescriptionKey: "Screen Recording permission is required."
            ])))
            return
        }

        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, error in
            guard let self else { return }
            if let error {
                completion(.failure(error))
                return
            }
            guard let content else {
                completion(.failure(NSError(domain: "TypeX.LiveOCR", code: 404, userInfo: [
                    NSLocalizedDescriptionKey: "Unable to enumerate screen capture sources."
                ])))
                return
            }

            let ownPid = ProcessInfo.processInfo.processIdentifier
            let ownWindows = content.windows.filter { $0.owningApplication?.processID == ownPid }

            let filter: SCContentFilter
            let captureSizePoints: CGSize
            let scaleFactor: CGFloat
            let sourceId: String
            let sourceLabel: String

            if config.sourceKind == "window", let wid = config.windowId {
                guard let win = content.windows.first(where: { $0.windowID == wid }) else {
                    completion(.failure(NSError(domain: "TypeX.LiveOCR", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "Selected window is no longer available."
                    ])))
                    return
                }
                filter = SCContentFilter(desktopIndependentWindow: win)
                captureSizePoints = win.frame.size
                scaleFactor = 2.0
                sourceId = "window:\(wid)"
                let t = (win.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let appName = win.owningApplication?.applicationName ?? "Window"
                sourceLabel = t.isEmpty ? appName : "\(appName) — \(t)"
            } else {
                let display = content.displays.first(where: { $0.displayID == config.displayId }) ?? content.displays.first
                guard let display else {
                    completion(.failure(NSError(domain: "TypeX.LiveOCR", code: 404, userInfo: [
                        NSLocalizedDescriptionKey: "No active display available for capture."
                    ])))
                    return
                }
                let excluded = config.excludeTypeX ? ownWindows : []
                filter = SCContentFilter(display: display, excludingWindows: excluded)
                scaleFactor = 2.0
                if let r = config.region, r.width >= 16, r.height >= 16 {
                    let clampedX = max(0, min(CGFloat(display.width) - 16, r.origin.x))
                    let clampedY = max(0, min(CGFloat(display.height) - 16, r.origin.y))
                    let clampedW = max(16, min(CGFloat(display.width) - clampedX, r.size.width))
                    let clampedH = max(16, min(CGFloat(display.height) - clampedY, r.size.height))
                    captureSizePoints = CGSize(width: clampedW, height: clampedH)
                    sourceId = "region:\(display.displayID):\(Int(clampedX)),\(Int(clampedY)),\(Int(clampedW))x\(Int(clampedH))"
                    sourceLabel = "Region \(Int(clampedW))×\(Int(clampedH)) on Display \(display.displayID)"
                } else {
                    captureSizePoints = CGSize(width: display.width, height: display.height)
                    sourceId = "display:\(display.displayID)"
                    sourceLabel = "Display (\(display.width)×\(display.height))"
                }
            }

            let scConfig = SCStreamConfiguration()
            let fpsClamped = max(1.0, min(10.0, config.fps))
            let intervalMs = Int((1000.0 / fpsClamped).rounded())
            scConfig.minimumFrameInterval = CMTime(value: Int64(intervalMs), timescale: 1000)
            scConfig.showsCursor = false
            scConfig.capturesAudio = false
            scConfig.queueDepth = 2
            scConfig.pixelFormat = kCVPixelFormatType_32BGRA

            if config.sourceKind != "window", let r = config.region, r.width >= 16, r.height >= 16,
               let display = content.displays.first(where: { $0.displayID == config.displayId }) ?? content.displays.first {
                let clampedX = max(0, min(CGFloat(display.width) - 16, r.origin.x))
                let clampedY = max(0, min(CGFloat(display.height) - 16, r.origin.y))
                let clampedW = max(16, min(CGFloat(display.width) - clampedX, r.size.width))
                let clampedH = max(16, min(CGFloat(display.height) - clampedY, r.size.height))
                scConfig.sourceRect = CGRect(x: clampedX, y: clampedY, width: clampedW, height: clampedH)
            }

            let pixelW = max(64, min(3840, Int((captureSizePoints.width * scaleFactor).rounded())))
            let pixelH = max(64, min(2400, Int((captureSizePoints.height * scaleFactor).rounded())))
            scConfig.width = pixelW
            scConfig.height = pixelH

            let newStream = SCStream(filter: filter, configuration: scConfig, delegate: self)
            do {
                try newStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.captureQueue)
            } catch {
                completion(.failure(error))
                return
            }

            self.stateLock.lock()
            self.activeConfig = config
            self.activeSourceId = sourceId
            self.activeSourceLabel = sourceLabel
            self.capturePaused = false
            self.captureRunning = true
            self.frameSeq = 0
            self.skippedStaticFrames = 0
            self.lastEvaluatedNs = 0
            self.lastHeartbeatNs = 0
            self.lastSignature = nil
            self.ocrInFlight = false
            self.stream = newStream
            self.stateLock.unlock()

            newStream.startCapture { startError in
                if let startError {
                    self.stopCaptureInternal(emitEvent: false)
                    completion(.failure(startError))
                } else {
                    completion(.success([
                        "capturing": true,
                        "paused": false,
                        "sourceId": sourceId,
                        "sourceLabel": sourceLabel,
                    ]))
                }
            }
        }
    }

    func pauseCapture() {
        stateLock.lock()
        capturePaused = true
        let active = captureRunning
        stateLock.unlock()
        if active {
            onEvent?(["kind": "captureState", "capturing": true, "paused": true])
        }
    }

    func resumeCapture() {
        stateLock.lock()
        capturePaused = false
        lastSignature = nil // force immediate re-evaluation on resume
        let active = captureRunning
        stateLock.unlock()
        if active {
            onEvent?(["kind": "captureState", "capturing": true, "paused": false])
        }
    }

    func stopCapture() {
        stopCaptureInternal(emitEvent: true)
    }

    private func stopCaptureInternal(emitEvent: Bool) {
        stateLock.lock()
        let currentStream = stream
        stream = nil
        captureRunning = false
        capturePaused = false
        activeConfig = nil
        lastSignature = nil
        stateLock.unlock()

        currentStream?.stopCapture { _ in }
        if emitEvent {
            onEvent?(["kind": "captureState", "capturing": false, "paused": false])
        }
    }

    // Fast 16x16 luma grid signature directly in memory; zero disk writes.
    private func frameSignature(_ pixelBuffer: CVPixelBuffer) -> [UInt8]? {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixelBuffer) else { return nil }
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        guard width >= 16, height >= 16 else { return nil }

        let ptr = base.assumingMemoryBound(to: UInt8.self)
        var sig = [UInt8](repeating: 0, count: 256)
        for gy in 0..<16 {
            let py = (gy * (height - 1)) / 15
            let rowOffset = py * bytesPerRow
            for gx in 0..<16 {
                let px = (gx * (width - 1)) / 15
                let idx = rowOffset + px * 4
                let b = Int(ptr[idx])
                let g = Int(ptr[idx + 1])
                let r = Int(ptr[idx + 2])
                sig[gy * 16 + gx] = UInt8((r * 77 + g * 150 + b * 29) >> 8)
            }
        }
        return sig
    }

    private func didMateriallyChange(_ next: [UInt8], from prev: [UInt8]?) -> Bool {
        guard let prev, prev.count == next.count else { return true }
        var changedCells = 0
        for i in 0..<next.count {
            if abs(Int(next[i]) - Int(prev[i])) >= 8 {
                changedCells += 1
                if changedCells >= 2 { return true }
            }
        }
        return false
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen else { return }
        guard CMSampleBufferIsValid(sampleBuffer) else { return }
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        let nowNs = DispatchTime.now().uptimeNanoseconds

        stateLock.lock()
        guard captureRunning, !capturePaused, let config = activeConfig, !ocrInFlight else {
            stateLock.unlock()
            return
        }
        let minIntervalNs = UInt64(1_000_000_000.0 / max(1.0, min(10.0, config.fps)))
        if lastEvaluatedNs != 0 && nowNs - lastEvaluatedNs < minIntervalNs {
            stateLock.unlock()
            return
        }
        let sig = frameSignature(pixelBuffer)
        let changed = sig.map { didMateriallyChange($0, from: lastSignature) } ?? true
        let heartbeatDue = lastHeartbeatNs == 0 || (nowNs - lastHeartbeatNs) >= 2_500_000_000
        if !changed && !heartbeatDue {
            skippedStaticFrames += 1
            stateLock.unlock()
            return
        }
        if let sig { lastSignature = sig }
        lastEvaluatedNs = nowNs
        if heartbeatDue { lastHeartbeatNs = nowNs }
        ocrInFlight = true
        frameSeq += 1
        let currentSeq = frameSeq
        let currentSourceId = activeSourceId
        let skippedCount = skippedStaticFrames
        stateLock.unlock()

        var cgImage: CGImage?
        let vtStatus = VTCreateCGImageFromCVPixelBuffer(pixelBuffer, options: nil, imageOut: &cgImage)
        guard vtStatus == noErr, let image = cgImage else {
            stateLock.lock()
            ocrInFlight = false
            stateLock.unlock()
            return
        }

        ocrQueue.async { [weak self] in
            guard let self else { return }
            defer {
                self.stateLock.lock()
                self.ocrInFlight = false
                self.stateLock.unlock()
            }

            let timestampMs = Double(Date().timeIntervalSince1970 * 1000.0)
            do {
                let recognized = try LiveOcrEngine.recognizeCGImage(
                    image,
                    sourceId: currentSourceId,
                    timestampMs: timestampMs,
                    frameSeq: currentSeq,
                    minConfidence: 0.0
                )
                let preview = config.includePreview ? LiveOcrEngine.encodePreviewDataUrl(image) : nil

                self.stateLock.lock()
                let stillRunning = self.captureRunning
                self.stateLock.unlock()
                guard stillRunning else { return }

                var eventPayload: Payload = [
                    "kind": "ocrFrame",
                    "frameSeq": currentSeq,
                    "timestampMs": timestampMs,
                    "sourceId": currentSourceId,
                    "observations": recognized.observations,
                    "ocrDurationMs": recognized.durationMs,
                    "skippedStaticFrames": skippedCount,
                ]
                if let preview {
                    eventPayload["previewDataUrl"] = preview
                }
                self.onEvent?(eventPayload)
            } catch {
                self.onEvent?([
                    "kind": "ocrError",
                    "code": "ocr",
                    "message": error.localizedDescription,
                ])
            }
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        let nsError = error as NSError
        stopCaptureInternal(emitEvent: false)
        let permissionDenied = !hasPermission() || nsError.code == -3801 || nsError.code == -3817
        onEvent?([
            "kind": "captureError",
            "code": permissionDenied ? "screenPermission" : "captureFailed",
            "message": permissionDenied
                ? "Screen Recording permission was denied or revoked."
                : "Screen capture stopped: \(error.localizedDescription)",
        ])
    }
}
