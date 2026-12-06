import CardfallCore
import CardfallVision
import CoreVideo
import SwiftUI
import UIKit

/// Demo mode (`-demo` launch argument), for screenshots on a simulator, which has no camera.
///
/// The camera picture is replaced by a still picture of a real card (Scryfall image) on a table, served as
/// frames to the calibration screen. The app then walks through its screens with real Scryfall cards: scanner,
/// review, the Foil? question, inventory (card sheet, price history, Movers), settings, calibration and Free scan. Before each screen it writes
/// `Documents/demo/NN-name.ready` and waits for `NN-name.ready.done`; the CI job takes a simulator screenshot
/// in between (.github/workflows/ios-screenshots.yml). `finished` (or `failed`) ends the run.
@MainActor
enum Demo {
    private static var step = 0
    private static let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("demo")

    /// Landscape frame the picture stands for (shown rotated upright, like the camera).
    private static let frameW = 1920, frameH = 1080

    /// Cards for the inventory (set, number, finish); the first two are the review cards.
    private static let cards: [(String, String, Finish)] = [
        ("dom", "1", .foil), ("dom", "168", .nonfoil), ("mh2", "138", .nonfoil), ("neo", "226", .foil),
        ("eld", "171", .nonfoil), ("m21", "160", .nonfoil), ("one", "1", .nonfoil), ("lci", "220", .nonfoil),
        ("woe", "222", .foil), ("mkm", "176", .nonfoil), ("blb", "1", .nonfoil), ("dsk", "1", .nonfoil),
    ]

    static func run(_ app: AppModel) async {
        try? FileManager.default.removeItem(at: dir)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        do {
            try await walk(app)
            mark("finished")
        } catch {
            mark("failed", text: "\(error)")
        }
    }

    private struct DemoError: Error, CustomStringConvertible {
        let description: String
    }

    private static func walk(_ app: AppModel) async throws {
        var found: [(ScryCard, Finish)] = []
        for (set, number, finish) in cards {
            if let c = try? await app.scryfall.cardBySetNumber(set, number) {
                found.append((c, c.finishList.contains(finish) ? finish : c.finishList.first ?? .nonfoil))
            }
        }
        guard found.count >= 3 else { throw DemoError(description: "Scryfall lookups failed (\(found.count) cards)") }
        let hero = found[0], second = found[1]

        // The still picture: the hero card on a table, and its calibration.
        guard let url = hero.0.image(.large).flatMap(URL.init(string:)),
              let cardImage = UIImage(data: try await URLSession.shared.data(from: url).0)
        else { throw DemoError(description: "card image") }
        let (picture, corners) = scene(cardImage)
        let cal = Calibration(corners: corners, videoW: frameW, videoH: frameH)
        app.settings.reviewMs = 5000
        app.settings.defaultStatus = .keep
        app.inventory.update { inv in
            for (c, f) in found.dropFirst(2) { inv.addCopy(c, finish: f) }
            if let c = found.last { inv.addCopy(c.0, finish: c.1) }
        }
        app.demoStart(picture: picture, frame: (frameW, frameH), calibration: cal)
        app.camera.showTorchForDemo()
        startFrames(app, picture)
        try await pause(2.5)
        await snap("scanner")

        // Torch brightness panel (long-press on the torch button).
        app.setTorchLevel(0.6)
        app.camera.showTorchForDemo(level: 0.6)
        app.torchPanel = true
        try await pause(1)
        await snap("torch")
        app.torchPanel = false
        app.camera.showTorchForDemo()
        try await pause(0.8)

        // Review: a foil mythic, matched by set + number.
        let thumb = cardImage.jpegData(compressionQuality: 0.7) ?? Data()
        app.demoReview(entry: entry(hero.0, finish: hero.1, foilUnsure: false), rec: recognition(hero.0, finish: hero.1, foilUnsure: false), thumb: thumb)
        try await pause(1.5)
        app.review?.hold()
        try await pause(1)
        await snap("review")
        app.review?.finishReview(removed: false)
        try await until(8) { app.review == nil }
        try await pause(1.5)

        // Review that asks "Foil?" (★ vs • unclear and the printing exists both ways).
        app.demoReview(entry: entry(second.0, finish: .nonfoil, foilUnsure: true), rec: recognition(second.0, finish: .nonfoil, foilUnsure: true), thumb: thumb)
        try await pause(2.2)
        await snap("review-foil-question")
        app.review?.answerFoil(false)
        try await until(8) { app.review == nil }
        try await pause(1.5)
        await snap("scanner-after")

        // Today's prices, 7-day change and store links from the daily extract (as a refresh would bring them).
        await app.inventory.refreshPrices(client: app.scryfall, daily: app.daily, force: true)
        app.sheet = .inventory
        try await pause(3)
        await snap("inventory")
        if let key = app.inventory.items.first(where: { $0.scryfallId == hero.0.id })?.key {
            app.demoRoute = .item(key)
            try await pause(3)
            await snap("card-sheet")
            app.demoRoute = .itemHistory
            try await pause(2)
            await snap("price-history")
            app.demoRoute = .close
            try await pause(1.2)
        }
        if app.inventory.items.contains(where: { $0.tcg7 != nil }) {
            app.demoRoute = .movers
            try await pause(2)
            await snap("movers")
            app.demoRoute = .close
            try await pause(1.2)
        }
        app.demoRoute = nil
        app.sheet = nil
        try await pause(1)

        app.sheet = .settings
        try await pause(1.5)
        await snap("settings")
        app.demoRoute = .settings("sound")
        try await pause(1.5)
        await snap("settings-sound")
        app.settings.advanced = true
        try await pause(0.5)
        app.demoRoute = .settings("prices")
        try await pause(3)
        await snap("settings-prices")
        app.demoRoute = .settings("footer")
        try await pause(2)
        await snap("settings-advanced")
        app.demoRoute = nil
        app.settings.advanced = false
        app.sheet = nil
        try await pause(1)

        app.openCalibration()
        try await pause(4)
        await snap("calibration")
        app.cancelCalibration()
        try await pause(1)

        app.settings.scanMode = .free
        try await pause(1)
        app.demoFound(corners)
        try await pause(0.6)
        await snap("free-scan")
        app.demoFound(nil)
        app.settings.scanMode = .drop
    }

    // MARK: Data

    private static func recognition(_ c: ScryCard, finish: Finish, foilUnsure: Bool) -> Recognition {
        var r = Recognition()
        r.status = .matched
        r.method = .setNumber
        r.card = c
        r.finish = finish
        r.foilRead = foilUnsure ? nil : finish != .nonfoil
        r.foilUnsure = foilUnsure
        r.parsed = ParsedCollector(setCode: c.set.uppercased(), setCandidates: [c.set], collectorNumber: c.collectorNumber,
                                   numberCandidates: [c.collectorNumber], lang: "EN", foil: foilUnsure ? nil : finish != .nonfoil)
        r.ms = 640
        return r
    }

    private static func entry(_ c: ScryCard, finish: Finish, foilUnsure: Bool) -> ScanEntry {
        ScanEntry(id: newId(), thumb: "", crops: ScanEntry.Crops(), rec: recognition(c, finish: finish, foilUnsure: foilUnsure))
    }

    // MARK: Picture

    /// Portrait 1080 × 1920 picture: the card upright on a table. Returns the picture and the card corners in
    /// normalised frame coordinates (title side first, like a calibration).
    private static func scene(_ card: UIImage) -> (UIImage, [Point]) {
        let W = CGFloat(frameH), H = CGFloat(frameW)
        let cw: CGFloat = 640, ch = cw * 88 / 63
        let rect = CGRect(x: (W - cw) / 2, y: (H - ch) / 2 + 40, width: cw, height: ch)
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        let img = UIGraphicsImageRenderer(size: CGSize(width: W, height: H), format: fmt).image { ctx in
            let g = ctx.cgContext
            let colors = [UIColor(red: 0.42, green: 0.35, blue: 0.27, alpha: 1).cgColor, UIColor(red: 0.2, green: 0.16, blue: 0.12, alpha: 1).cgColor] as CFArray
            let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            g.drawRadialGradient(grad, startCenter: CGPoint(x: W * 0.45, y: H * 0.35), startRadius: 0, endCenter: CGPoint(x: W * 0.5, y: H * 0.5),
                                 endRadius: H * 0.75, options: [.drawsAfterEndLocation])
            // Faint wood grain.
            for i in 0..<60 {
                let y = CGFloat(i) * H / 60 + CGFloat((i * 37) % 11)
                g.setStrokeColor(UIColor.black.withAlphaComponent(0.06 + Double(i % 3) * 0.02).cgColor)
                g.setLineWidth(CGFloat(2 + i % 4))
                g.move(to: CGPoint(x: 0, y: y))
                g.addCurve(to: CGPoint(x: W, y: y + 18), control1: CGPoint(x: W * 0.3, y: y - 12), control2: CGPoint(x: W * 0.7, y: y + 26))
                g.strokePath()
            }
            g.setShadow(offset: CGSize(width: 0, height: 14), blur: 28, color: UIColor.black.withAlphaComponent(0.55).cgColor)
            UIColor.black.setFill()
            UIBezierPath(roundedRect: rect, cornerRadius: 30).fill()
            g.setShadow(offset: .zero, blur: 0)
            UIBezierPath(roundedRect: rect, cornerRadius: 30).addClip()
            card.draw(in: rect)
        }
        // Upright (u, v) → frame (x, y) = (v, 1 − u).
        let toFrame = { (p: CGPoint) in Point(x: Double(p.y / H), y: Double(1 - p.x / W)) }
        let corners = [CGPoint(x: rect.minX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.minY),
                       CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY)].map(toFrame)
        return (img, corners)
    }

    /// Serves the picture, as a landscape 420f frame, to frame requests (calibration preview, Auto).
    private static func startFrames(_ app: AppModel, _ picture: UIImage) {
        guard let cg = picture.cgImage, let gray = GrayImage(cgImage: cg) else { return }
        var pbOut: CVPixelBuffer?
        CVPixelBufferCreate(nil, frameW, frameH, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                            [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pbOut)
        guard let pb = pbOut else { return }
        CVPixelBufferLockBaseAddress(pb, [])
        if let y = CVPixelBufferGetBaseAddressOfPlane(pb, 0)?.assumingMemoryBound(to: UInt8.self) {
            let stride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
            // Frame pixel (fx, fy) shows upright pixel (W − 1 − fy, fx).
            for fy in 0..<frameH {
                for fx in 0..<frameW { y[fy * stride + fx] = gray.data[fx * gray.w + (gray.w - 1 - fy)] }
            }
        }
        if let uv = CVPixelBufferGetBaseAddressOfPlane(pb, 1) {
            memset(uv, 128, CVPixelBufferGetBytesPerRowOfPlane(pb, 1) * CVPixelBufferGetHeightOfPlane(pb, 1))
        }
        CVPixelBufferUnlockBaseAddress(pb, [])
        let frames = app.frames
        Thread.detachNewThread {
            while true {
                frames.serveRequest(pb)
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
    }

    // MARK: Handshake with the CI job

    private static func pause(_ s: Double) async throws {
        try await Task.sleep(nanoseconds: UInt64(s * 1_000_000_000))
    }

    private static func until(_ timeout: Double, _ cond: () -> Bool) async throws {
        let end = Date().addingTimeInterval(timeout)
        while !cond() && Date() < end { try await pause(0.2) }
    }

    private static func mark(_ name: String, text: String = "") {
        try? Data(text.utf8).write(to: dir.appendingPathComponent(name))
    }

    /// Asks the CI job for a screenshot and waits until it is taken (at most 2 min).
    private static func snap(_ name: String) async {
        step += 1
        let file = String(format: "%02d-%@", step, name)
        mark(file + ".ready")
        let done = dir.appendingPathComponent(file + ".ready.done")
        let end = Date().addingTimeInterval(120)
        while !FileManager.default.fileExists(atPath: done.path) && Date() < end { try? await pause(0.2) }
    }
}
