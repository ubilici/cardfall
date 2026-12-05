import CardfallCore
import CoreImage
import CoreVideo
import Foundation
import QuartzCore

/// Runs on the camera's frame queue: motion detection on the card zone, capture (with frame averaging of the
/// collector crop), the live read-quality measurement and one-shot frame requests (Auto calibration).
/// Results go to the main queue through the callbacks.
final class FrameProcessor: @unchecked Sendable {
    private let lock = NSLock()
    private var _geom: CardGeometry?
    private var _active = false
    private var _measureQuality = true
    private var _forceCapture = false
    private var _resetRef = false
    private var _frameRequest: (@Sendable (CVPixelBuffer) -> Void)?

    /// Calibration geometry for the current frame size (nil = not calibrated: no motion, no capture).
    var geom: CardGeometry? {
        get { lock.withLock { _geom } }
        set {
            lock.withLock {
                _geom = newValue
                _resetRef = true
            }
        }
    }

    /// Treat what lies in the zone now as already captured (after calibrating, or at start).
    func resetReference() { lock.withLock { _resetRef = true } }

    /// Motion detection on (off while panels / the review are open, or the user paused).
    var active: Bool {
        get { lock.withLock { _active } }
        set { lock.withLock { _active = newValue } }
    }

    var measureQuality: Bool {
        get { lock.withLock { _measureQuality } }
        set { lock.withLock { _measureQuality = newValue } }
    }

    /// Sensitivity / stable time, applied on the frame queue.
    var sensitivity: Sensitivity = .medium
    var stableMs = 300

    // Main-queue callbacks.
    var onState: ((MotionState, Double) -> Void)?
    var onQuality: ((Quality) -> Void)?
    var onShutter: (() -> Void)?
    var onCapture: ((Capture) -> Void)?
    var onFrameSize: ((Int, Int) -> Void)?

    // Frame-queue state.
    private let motion = MotionDetector()
    private var lastTick = 0.0
    private var pendingReset = false
    private var lastQuality = 0.0
    private var lastLevelSent = 0.0
    private var frameW = 0, frameH = 0
    private var current: CVPixelBuffer?
    private var pending: (capture: Capture, regions: [GrayRegion])?
    private let ci = CIContext(options: [.useSoftwareRenderer: false])

    init() {
        motion.onState = { [weak self] s in self?.sendState(s) }
        motion.onCapture = { [weak self] in self?.beginCapture() }
    }

    /// Manual capture ("Scan now"): taken on the next frame.
    func forceCapture() { lock.withLock { _forceCapture = true } }

    /// Hands the next frame to `body` on the frame queue (e.g. for Auto calibration).
    func requestFrame(_ body: @escaping @Sendable (CVPixelBuffer) -> Void) { lock.withLock { _frameRequest = body } }

    /// Demo mode (no camera): answers a pending frame request with a still frame. No motion detection runs.
    func serveRequest(_ pb: CVPixelBuffer) {
        let request = lock.withLock { () -> (@Sendable (CVPixelBuffer) -> Void)? in
            defer { _frameRequest = nil }
            return _frameRequest
        }
        request?(pb)
    }

    private func sendState(_ s: MotionState) {
        let level = motion.level
        DispatchQueue.main.async { self.onState?(s, level) }
    }

    func process(_ pb: CVPixelBuffer) {
        let now = CACurrentMediaTime()
        let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
        if w != frameW || h != frameH {
            frameW = w
            frameH = h
            DispatchQueue.main.async { self.onFrameSize?(w, h) }
        }
        let (request, force, active, geom, wantQuality, resetRef) = lock.withLock { () -> ((@Sendable (CVPixelBuffer) -> Void)?, Bool, Bool, CardGeometry?, Bool, Bool) in
            let r = (_frameRequest, _forceCapture, _active, _geom, _measureQuality, _resetRef)
            _frameRequest = nil
            _forceCapture = false
            _resetRef = false
            return r
        }
        if let request { request(pb) }
        if resetRef { pendingReset = true }
        guard let geom, geom.frameW == w, geom.frameH == h else {
            if motion.state != .stopped { motion.stop() }
            return
        }
        current = pb
        defer { current = nil }
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }

        if pending != nil { continueAveraging(pb) }
        if force {
            motion.forceCapture()
            return
        }
        motion.sensitivity = sensitivity
        motion.stableMs = stableMs
        if active {
            if motion.state == .stopped { motion.start() }
            if motion.state == .paused { motion.resume(now: now) }
        } else if motion.state != .stopped && motion.state != .paused {
            motion.pause()
        }
        if now - lastTick >= MOTION_TICK, let luma = Luma(pb) {
            lastTick = now
            let sample = sampleZone(luma.base, stride: luma.stride, frameW: w, frameH: h, zone: geom.zone)
            motion.step(sample, now: now)
            if pendingReset {
                motion.resetReference()
                pendingReset = false
            }
            if abs(motion.level - lastLevelSent) > 0.002 {
                lastLevelSent = motion.level
                sendState(motion.state)
            }
        }
        if wantQuality && pending == nil && motion.state != .motion && motion.state != .settling && now - lastQuality > 1, let luma = Luma(pb) {
            lastQuality = now
            let q = geom.quality(luma.region(geom.roiBox(geom.cal.collectorRoi)), geom.cal.collectorRoi)
            DispatchQueue.main.async { self.onQuality?(q) }
        }
    }

    /// The motion detector decided: capture this frame.
    private func beginCapture() {
        guard let pb = current, let geom, let luma = Luma(pb) else { return }
        let cb = geom.roiBox(geom.cal.collectorRoi), tb = geom.roiBox(geom.cal.titleRoi)
        let cap = Capture(id: newId(), time: Date(), geom: geom, collector: luma.region(cb), title: luma.region(tb), thumb: thumbnail(pb, geom.zone) ?? Data())
        pending = (cap, [cap.collector])
        DispatchQueue.main.async { self.onShutter?() }
    }

    /// Averages the collector crop of the next frames while the card lies still; a clearly different frame
    /// (card or hand moving) ends it, so a new drop never blends in.
    private func continueAveraging(_ pb: CVPixelBuffer) {
        guard var p = pending, let luma = Luma(pb) else { return }
        let first = p.regions[0]
        let next = luma.region(PixelBox(x: first.offX, y: first.offY, w: first.w, h: first.h))
        let moved = next.data.count != first.data.count || frameDiff(first.data, next.data) > 6
        if !moved { p.regions.append(next) }
        if moved || p.regions.count >= Config.averageFrames {
            var cap = p.capture
            cap.collector = averageRegions(p.regions) ?? first
            cap.frames = p.regions.count
            pending = nil
            DispatchQueue.main.async { self.onCapture?(cap) }
        } else {
            pending = p
        }
    }

    /// Small upright JPEG of the card zone for the scan log and the "not recognised" review.
    private func thumbnail(_ pb: CVPixelBuffer, _ z: PixelBox) -> Data? {
        let H = CVPixelBufferGetHeight(pb)
        let rect = CGRect(x: z.x, y: H - (z.y + z.h), width: z.w, height: z.h)
        var img = CIImage(cvPixelBuffer: pb).cropped(to: rect).oriented(.right)
        let s = 320 / max(img.extent.width, img.extent.height)
        img = img.transformed(by: CGAffineTransform(scaleX: s, y: s))
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        return ci.jpegRepresentation(of: img, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [:])
    }
}

/// The luma (Y) plane of a locked 4:2:0 pixel buffer.
struct Luma {
    let base: UnsafePointer<UInt8>
    let stride: Int
    let width: Int
    let height: Int

    init?(_ pb: CVPixelBuffer) {
        guard CVPixelBufferGetPlaneCount(pb) >= 1, let p = CVPixelBufferGetBaseAddressOfPlane(pb, 0) else { return nil }
        base = UnsafePointer(p.assumingMemoryBound(to: UInt8.self))
        stride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
        width = CVPixelBufferGetWidthOfPlane(pb, 0)
        height = CVPixelBufferGetHeightOfPlane(pb, 0)
    }

    /// Copies a box of the plane.
    func region(_ b: PixelBox) -> GrayRegion {
        let x0 = max(0, min(width - 1, b.x)), y0 = max(0, min(height - 1, b.y))
        let w = max(1, min(width - x0, b.w)), h = max(1, min(height - y0, b.h))
        var data = [UInt8](repeating: 0, count: w * h)
        data.withUnsafeMutableBufferPointer { dst in
            for y in 0..<h {
                (dst.baseAddress! + y * w).update(from: base + (y0 + y) * stride + x0, count: w)
            }
        }
        return GrayRegion(data: data, w: w, h: h, offX: x0, offY: y0)
    }

    /// The whole plane (Auto calibration).
    var all: GrayRegion { region(PixelBox(x: 0, y: 0, w: width, h: height)) }
}

extension GrayRegion {
    /// A box of this region (frame coordinates), clamped to it.
    func crop(_ b: PixelBox) -> GrayRegion {
        let x0 = max(offX, min(offX + w - 1, b.x)), y0 = max(offY, min(offY + h - 1, b.y))
        let cw = max(1, min(offX + w - x0, b.w)), ch = max(1, min(offY + h - y0, b.h))
        var out = [UInt8](repeating: 0, count: cw * ch)
        for y in 0..<ch {
            let src = (y0 - offY + y) * w + (x0 - offX)
            out.replaceSubrange(y * cw..<(y + 1) * cw, with: data[src..<src + cw])
        }
        return GrayRegion(data: out, w: cw, h: ch, offX: x0, offY: y0)
    }
}
