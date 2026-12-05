import CardfallCore
@testable import CardfallVision
import CoreGraphics
import CoreText
import Foundation
import XCTest

/// Vision replay on collector crops rendered with Core Text (light text on a dark border, like a real card).
final class VisionReplayTests: XCTestCase {
    private func render(_ lines: [String], w: Int = 700, h: Int = 154, size: CGFloat = 40) -> GrayImage {
        var data = [UInt8](repeating: 0, count: w * h)
        data.withUnsafeMutableBytes { buf in
            let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
            ctx.setFillColor(gray: 0.1, alpha: 1)
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            let font = CTFontCreateWithName("Menlo-Bold" as CFString, size, nil)
            let attrs: [NSAttributedString.Key: Any] = [
                NSAttributedString.Key(kCTFontAttributeName as String): font,
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0.92, alpha: 1),
            ]
            for (n, l) in lines.enumerated() {
                let line = CTLineCreateWithAttributedString(NSAttributedString(string: l, attributes: attrs))
                ctx.textPosition = CGPoint(x: 20, y: CGFloat(h) - 20 - size - CGFloat(n) * size * 1.5)
                CTLineDraw(line, ctx)
            }
        }
        return GrayImage(w: w, h: h, data: data)
    }

    private func entry(_ id: String, _ img: GrayImage, set: String?, number: String?, finish: String = "nonfoil") -> [String: Any] {
        var e: [String: Any] = ["id": id, "status": set == nil ? "failed" : "matched", "finish": finish,
                                "crops": ["collector": img.pngDataURL!]]
        if let set, let number { e["card"] = ["set": set, "number": number, "name": "Test"] }
        return e
    }

    func testDataURLRoundTrip() throws {
        let img = render(["0168 C"])
        let back = try XCTUnwrap(GrayImage(dataURL: try XCTUnwrap(img.pngDataURL)))
        XCTAssertEqual(back, img)
    }

    func testReplayScoresAgainstTheFinalCard() throws {
        let json: [String: Any] = ["app": "cardfall", "entries": [
            entry("a", render(["0168 C", "DOM • EN"]), set: "dom", number: "168"),
            // The List: read as the original printing.
            entry("b", render(["0123 R", "M21 • EN"]), set: "plst", number: "M21-123"),
            // No truth (failed scan): replayed, not scored.
            entry("c", render(["0042 U", "ELD • EN"]), set: nil, number: nil),
            // Unreadable crop: skipped.
            ["id": "d", "status": "failed", "crops": [:]],
        ]]
        let export = try JSONDecoder().decode(ReplayExport.self, from: JSONSerialization.data(withJSONObject: json))
        let report = try VisionReplay.run(export, knownSets: ["dom", "m21", "eld"])
        XCTAssertEqual(report.rows.map(\.id), ["a", "b", "c"])
        XCTAssertEqual(report.summary.entries, 3)
        XCTAssertEqual(report.summary.withTruth, 2)
        let a = report.rows[0], b = report.rows[1]
        XCTAssertEqual(a.read.set, "dom", a.texts.joined(separator: " | "))
        XCTAssertEqual(a.read.number, "168", a.texts.joined(separator: " | "))
        XCTAssertEqual(b.truth?.set, "m21")
        XCTAssertEqual(b.truth?.number, "123")
        XCTAssertEqual(b.read.set, "m21", b.texts.joined(separator: " | "))
        XCTAssertEqual(report.summary.both, 2)
        XCTAssertNil(report.rows[2].truth)

        // Same JSON keys as the web report (scripts/replay-compare.mjs reads both).
        let out = try JSONSerialization.jsonObject(with: JSONEncoder().encode(report)) as! [String: Any]
        let summary = out["summary"] as! [String: Any]
        for k in ["entries", "withTruth", "set", "number", "both", "foil", "foilConfusion", "evidence"] { XCTAssertNotNil(summary[k], k) }
        let row = (out["rows"] as! [[String: Any]])[0]
        for k in ["id", "truth", "read", "setOk", "numberOk", "foilOk", "evidence", "texts", "separator"] { XCTAssertNotNil(row[k], k) }
    }

    func testTruthOfTheListAndFinish() {
        let e = ReplayExport.Entry(id: "x", status: "matched", card: .init(set: "plst", number: "DOM-168"), finish: "etched", crops: nil)
        let t = VisionReplay.truth(e)
        XCTAssertEqual(t?.set, "dom")
        XCTAssertEqual(t?.number, "168")
        XCTAssertEqual(t?.foil, true)
        XCTAssertNil(VisionReplay.truth(.init(id: "y", status: "choose", card: .init(set: "dom", number: "1"), finish: nil, crops: nil)))
    }
}
