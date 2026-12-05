import Foundation

// Motion detection on a low-res view of the card zone (pure state machine; the app feeds it samples).
// idle ──motion──▶ motion ──quiet──▶ settling ──still for stableMs──▶ capture (if the zone really changed
// since the previous capture) ──▶ idle. Port of src/motion.ts.

public enum MotionState: String, Sendable {
    case idle, motion, settling, paused, stopped

    public var label: String {
        switch self {
        case .idle: return "Waiting for card"
        case .motion: return "Motion…"
        case .settling: return "Settling…"
        case .paused: return "Paused"
        case .stopped: return "Stopped"
        }
    }
}

/// Sample grid of the zone (portrait card: taller than wide).
public let MOTION_SAMPLE_W = 48
public let MOTION_SAMPLE_H = 64
/// Seconds between motion steps.
public let MOTION_TICK = 0.066

private func thresholds(_ s: Sensitivity) -> (motion: Double, newCard: Double) {
    switch s {
    case .high: return (0.012, 0.05)
    case .medium: return (0.025, 0.08)
    case .low: return (0.06, 0.12)
    }
}

/// Fraction of pixels whose brightness changed by more than `t`. With `normalize`, global brightness shifts are ignored.
public func changedFraction(_ a: [UInt8], _ b: [UInt8], _ t: Double, normalize: Bool = false) -> Double {
    let n = min(a.count, b.count)
    if n == 0 { return 0 }
    var shift = 0.0
    if normalize {
        var sa = 0, sb = 0
        for i in 0..<n {
            sa += Int(a[i])
            sb += Int(b[i])
        }
        shift = Double(sb - sa) / Double(n)
    }
    var c = 0
    for i in 0..<n where abs(Double(b[i]) - Double(a[i]) - shift) > t { c += 1 }
    return Double(c) / Double(n)
}

/// Samples a luma box of a frame into a w×h grid (box average per cell). `luma` is row-major with `stride` bytes per row.
public func sampleZone(_ luma: UnsafePointer<UInt8>, stride: Int, frameW: Int, frameH: Int, zone: PixelBox,
                       w: Int = MOTION_SAMPLE_W, h: Int = MOTION_SAMPLE_H) -> [UInt8] {
    var out = [UInt8](repeating: 0, count: w * h)
    let zx = max(0, min(frameW - 1, zone.x)), zy = max(0, min(frameH - 1, zone.y))
    let zw = max(1, min(frameW - zx, zone.w)), zh = max(1, min(frameH - zy, zone.h))
    for j in 0..<h {
        for i in 0..<w {
            // Cell in the zone; 4 sub-samples per cell are enough for motion.
            var s = 0
            for k in 0..<4 {
                let fx = (Double(i) + (k % 2 == 0 ? 0.25 : 0.75)) / Double(w)
                let fy = (Double(j) + (k < 2 ? 0.25 : 0.75)) / Double(h)
                let x = zx + min(zw - 1, Int(fx * Double(zw)))
                let y = zy + min(zh - 1, Int(fy * Double(zh)))
                s += Int(luma[y * stride + x])
            }
            out[j * w + i] = UInt8(s / 4)
        }
    }
    return out
}

public final class MotionDetector {
    public private(set) var state: MotionState = .stopped
    /// Last frame-to-frame changed fraction (0–1), for the UI meter.
    public private(set) var level = 0.0
    /// Changed fraction vs the last captured frame.
    public private(set) var refDiff = 0.0
    public var sensitivity: Sensitivity = .medium
    public var stableMs = 300

    public var onCapture: () -> Void = {}
    public var onState: (MotionState) -> Void = { _ in }

    private var prev: [UInt8]?
    private var ref: [UInt8]?
    private var latest: [UInt8]?
    private var settleStart = 0.0
    private var lastRefCheck = 0.0

    public init() {}

    private func set(_ s: MotionState) {
        guard s != state else { return }
        state = s
        onState(s)
    }

    public func start() {
        guard state == .stopped else { return }
        prev = nil
        set(.idle)
    }

    public func stop() { set(.stopped) }

    public func pause() {
        if state != .stopped { set(.paused) }
    }

    /// After a pause, re-check the zone: a card that landed meanwhile still gets captured.
    public func resume(now: Double) {
        guard state == .paused else { return }
        prev = nil
        settleStart = now
        set(.settling)
    }

    /// Treat what is in the zone now as already captured (e.g. the card lying there at start).
    public func resetReference() { ref = latest }

    /// Manual capture ("Scan now").
    public func forceCapture() {
        ref = latest
        onCapture()
    }

    /// One step with a fresh zone sample at time `now` (seconds).
    public func step(_ cur: [UInt8], now: Double) {
        latest = cur
        guard state != .paused && state != .stopped else { return }
        if ref == nil { ref = cur }
        guard let p = prev else {
            prev = cur
            return
        }
        let T = thresholds(sensitivity)
        let frac = changedFraction(p, cur, 18)
        prev = cur
        level = frac
        let still = frac < T.motion * 0.4
        switch state {
        case .idle:
            if frac > T.motion {
                set(.motion)
            } else if now - lastRefCheck > 0.5 {
                // Safety net: the zone changed without us seeing the motion (dropped frames, slow slide).
                lastRefCheck = now
                refDiff = changedFraction(ref!, cur, 28, normalize: true)
                if refDiff > T.newCard {
                    settleStart = now
                    set(.settling)
                }
            }
        case .motion:
            if still {
                settleStart = now
                set(.settling)
            }
        case .settling:
            if !still {
                set(.motion)
            } else if (now - settleStart) * 1000 >= Double(stableMs) {
                refDiff = changedFraction(ref!, cur, 28, normalize: true)
                set(.idle)
                if refDiff > T.newCard {
                    ref = cur
                    onCapture()
                }
            }
        case .paused, .stopped:
            break
        }
    }
}
