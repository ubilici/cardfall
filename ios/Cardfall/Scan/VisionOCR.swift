import CardfallCore
import CardfallVision
import CoreGraphics
import CoreImage
import UIKit
import Vision

/// One capture: the luma crops of the collector line and the title, copied from the frame at capture time.
struct Capture: @unchecked Sendable {
    let id: String
    let time: Date
    let geom: CardGeometry
    var collector: GrayRegion
    let title: GrayRegion
    /// JPEG of the card zone, upright.
    let thumb: Data
    var frames = 1
}

/// OCR of one capture with Vision: two collector passes (normalised gray, then adaptive-binarised) and the title.
struct VisionCaptureReader: CaptureReader {
    let capture: Capture
    var passNames: [String] { VisionCollector.passNames }

    private var raw: GrayImage {
        capture.geom.warp(capture.collector, capture.geom.cal.collectorRoi, pxPerMm: Config.ocrPxPerMm)
    }

    func collector(pass: Int) async throws -> (OcrResult, GrayImage) {
        try VisionCollector.read(raw, pass: pass)
    }

    func title() async throws -> OcrResult {
        try VisionOCR.read(titleImage(), languageCorrection: true)
    }

    func titleImage() -> GrayImage {
        let t = capture.geom.warp(capture.title, capture.geom.cal.titleRoi, pxPerMm: Config.ocrPxPerMm)
        return pad(normalizeForOcr(t).img, 16)
    }

    /// Crops for the scan log (raw collector crop, binarised OCR input, title).
    func crops() -> ScanEntry.Crops {
        let r = raw
        return ScanEntry.Crops(collector: r.pngDataURL, collectorOcr: VisionCollector.binaryInput(r).pngDataURL, title: titleImage().pngDataURL)
    }
}

/// "Auto" calibration: finds the card outline with Vision's rectangle detector, then picks the title side by
/// reading the collector line both ways round.
enum CardDetector {
    /// The card outline in a frame (pixels), or nil. With `near` (normalised frame point, e.g. where the user
    /// tapped), a card under that point wins over a bigger one elsewhere.
    static func detect(_ pb: CVPixelBuffer, near: Point? = nil) -> Quad? {
        let W = Double(CVPixelBufferGetWidth(pb)), H = Double(CVPixelBufferGetHeight(pb))
        let req = VNDetectRectanglesRequest()
        req.minimumAspectRatio = 0.4
        req.maximumAspectRatio = 1
        req.minimumSize = 0.1
        req.maximumObservations = 8
        req.quadratureTolerance = 30
        req.minimumConfidence = 0.3
        try? VNImageRequestHandler(cvPixelBuffer: pb, orientation: .up, options: [:]).perform([req])
        let quads: [Quad] = (req.results ?? []).map { o in
            [o.topLeft, o.topRight, o.bottomRight, o.bottomLeft].map { Point(x: Double($0.x) * W, y: (1 - Double($0.y)) * H) }
        }
        // Card-shaped (63 × 88 mm ≈ 0.716) in pixels, biggest first.
        let d = { (a: Point, b: Point) in hypot(a.x - b.x, a.y - b.y) }
        let cardLike = quads.filter { q in
            let s1 = (d(q[0], q[1]) + d(q[2], q[3])) / 2, s2 = (d(q[1], q[2]) + d(q[3], q[0])) / 2
            let ratio = min(s1, s2) / max(s1, s2)
            return ratio > 0.6 && ratio < 0.85
        }
        func area(_ q: Quad) -> Double {
            abs((0..<4).reduce(0.0) { $0 + q[$1].x * q[($1 + 1) % 4].y - q[($1 + 1) % 4].x * q[$1].y }) / 2
        }
        if let n = near {
            let p = Point(x: n.x * W, y: n.y * H)
            if let hit = cardLike.filter({ contains($0, p) }).min(by: { area($0) < area($1) }) { return orderCardQuad(hit) }
        }
        guard let best = cardLike.max(by: { area($0) < area($1) }) else { return nil }
        return orderCardQuad(best)
    }

    /// Point inside a convex quad (same side of every edge).
    static func contains(_ q: Quad, _ p: Point) -> Bool {
        var sign = 0.0
        for i in 0..<4 {
            let a = q[i], b = q[(i + 1) % 4]
            let c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
            if c == 0 { continue }
            if sign == 0 { sign = c } else if (c > 0) != (sign > 0) { return false }
        }
        return true
    }

    /// Of a quad and its 180° turn, the one whose collector line reads better.
    static func pickTitleSide(_ q: Quad, frame: GrayRegion, frameW: Int, frameH: Int, knownSets: Set<String>) -> Quad {
        func score(_ quad: Quad) -> Int {
            let cal = Calibration(corners: quad.map { Point(x: $0.x / Double(frameW), y: $0.y / Double(frameH)) }, videoW: frameW, videoH: frameH)
            guard let g = CardGeometry(cal, frameW: frameW, frameH: frameH) else { return -1 }
            let crop = pad(normalizeForOcr(g.warp(frame, cal.collectorRoi, pxPerMm: Config.ocrPxPerMm)).img, 16)
            guard let r = try? VisionOCR.read(crop, languageCorrection: false) else { return 0 }
            let p = parseCollectorText(r.text, knownSets: knownSets)
            return (p.setCandidates.isEmpty ? 0 : 3) + (p.numberCandidates.isEmpty ? 0 : 2) + (p.lang == nil ? 0 : 2) + min(3, r.text.count / 6)
        }
        let flipped = flipQuad(q)
        return score(flipped) > score(q) ? flipped : q
    }
}
