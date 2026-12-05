import CardfallCore
import CardfallVision
import UIKit
import XCTest
@testable import Cardfall

/// Vision OCR on rendered collector lines (runs on the simulator, so it checks the whole OCR → parse path).
final class VisionOCRTests: XCTestCase {
    /// Renders dark text on a light background as an 8-bit gray image, like an OCR crop.
    private func render(_ lines: [String], size: CGSize = CGSize(width: 900, height: 140), font: CGFloat = 34) -> GrayImage {
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        let img = UIGraphicsImageRenderer(size: size, format: fmt).image { ctx in
            UIColor(white: 0.93, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: font, weight: .medium), .foregroundColor: UIColor(white: 0.1, alpha: 1)]
            for (n, l) in lines.enumerated() {
                (l as NSString).draw(at: CGPoint(x: 24, y: 16 + CGFloat(n) * (font * 1.4)), withAttributes: attrs)
            }
        }
        let cg = img.cgImage!
        let w = cg.width, h = cg.height
        var data = [UInt8](repeating: 0, count: w * h)
        let ctx = CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                            bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        return GrayImage(w: w, h: h, data: data)
    }

    func testReadsCollectorLine() throws {
        let img = render(["0123/280 R", "M21 • EN   ARTIST NAME"])
        let r = try VisionOCR.read(img, languageCorrection: false)
        XCTAssertGreaterThan(r.confidence, 30, r.text)
        XCTAssertEqual(r.text.split(separator: "\n").count, 2, r.text)
        let p = parseCollectorText(r.text, knownSets: ["m21"])
        XCTAssertEqual(p.setCode, "M21", r.text)
        XCTAssertEqual(p.collectorNumber, "123", r.text)
        XCTAssertEqual(p.lang, "EN", r.text)
        XCTAssertFalse(r.words.isEmpty)
    }

    func testWordBoxesAreInPixels() throws {
        let img = render(["M21 EN"])
        let r = try VisionOCR.read(img, languageCorrection: false)
        let w = try XCTUnwrap(r.words.first, r.text)
        XCTAssertGreaterThan(w.bbox.x0, 10)
        XCTAssertLessThan(w.bbox.x1, Double(img.w))
        XCTAssertLessThan(w.bbox.y0, w.bbox.y1)
        XCTAssertLessThan(w.bbox.y1, 90)
    }

    func testEmptyImageReadsNothing() throws {
        let r = try VisionOCR.read(GrayImage(w: 400, h: 100, fill: 230), languageCorrection: false)
        XCTAssertEqual(r.text, "")
    }
}
