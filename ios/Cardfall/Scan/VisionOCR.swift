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
    /// The card outline in a frame (pixels), or nil. With `near` (normalised frame point, where the user
    /// tapped): the card under that point, never another one (`pickCard`). Without it: the biggest card.
    static func detect(_ pb: CVPixelBuffer, near: Point? = nil) -> Quad? {
        let W = Double(CVPixelBufferGetWidth(pb)), H = Double(CVPixelBufferGetHeight(pb))
        let tap = near.map { Point(x: $0.x * W, y: $0.y * H) }
        if let q = pickCard(rectangles(pb, W: W, H: H), near: tap) { return orderCardQuad(q) }
        // Many cards in view: Vision keeps only its best few rectangles and may drop the tapped one. Look again
        // in a window around the tap.
        guard let n = near else { return nil }
        let side = 0.6
        let roi = CGRect(x: min(max(n.x - side / 2, 0), 1 - side), y: min(max((1 - n.y) - side / 2, 0), 1 - side),
                         width: side, height: side)
        return pickCard(rectangles(pb, W: W, H: H, roi: roi), near: tap).map(orderCardQuad)
    }

    /// Card-shaped rectangles (63 × 88 mm ≈ 0.716) in pixels. `roi`: Vision's normalised region (origin bottom left).
    private static func rectangles(_ pb: CVPixelBuffer, W: Double, H: Double, roi: CGRect? = nil) -> [Quad] {
        let req = VNDetectRectanglesRequest()
        req.minimumAspectRatio = 0.4
        req.maximumAspectRatio = 1
        req.minimumSize = roi == nil ? 0.1 : 0.15
        req.maximumObservations = 16
        req.quadratureTolerance = 30
        req.minimumConfidence = 0.3
        if let roi { req.regionOfInterest = roi }
        try? VNImageRequestHandler(cvPixelBuffer: pb, orientation: .up, options: [:]).perform([req])
        let r = roi ?? CGRect(x: 0, y: 0, width: 1, height: 1)
        let quads: [Quad] = (req.results ?? []).map { o in
            // Results are normalised to the region of interest.
            [o.topLeft, o.topRight, o.bottomRight, o.bottomLeft].map {
                Point(x: (r.minX + Double($0.x) * r.width) * W, y: (1 - (r.minY + Double($0.y) * r.height)) * H)
            }
        }
        let d = { (a: Point, b: Point) in hypot(a.x - b.x, a.y - b.y) }
        return quads.filter { q in
            let s1 = (d(q[0], q[1]) + d(q[2], q[3])) / 2, s2 = (d(q[1], q[2]) + d(q[3], q[0])) / 2
            let ratio = min(s1, s2) / max(s1, s2)
            return ratio > 0.6 && ratio < 0.85
        }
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
