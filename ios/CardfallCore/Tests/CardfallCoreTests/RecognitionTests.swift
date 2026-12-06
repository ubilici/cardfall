import XCTest
@testable import CardfallCore

private func rng(_ seed: UInt32) -> () -> Double {
    var s = seed
    return {
        s = s &* 1664525 &+ 1013904223
        return Double(s) / 4294967296
    }
}

/// A light background with a dark ★ or • of `size` px, blurred and noisy like a camera crop. The star is
/// drawn a little differently from the matcher's template (fatter, slightly rotated).
private func glyph(_ kind: SeparatorKind, _ size: Double, _ sigma: Double, _ noise: Double, _ seed: UInt32) -> GrayImage {
    let w = 48, h = 36
    let r = rng(seed)
    let cx = 24 + r() - 0.5, cy = 18 + r() - 0.5
    let rot = kind == .star ? (r() - 0.5) * 0.12 : 0
    let cov = gaussianBlur(renderShape(w, h, ShapeParams(kind: kind, cx: cx, cy: cy, size: size, inner: kind == .star ? 0.4 : nil, rot: rot)), w, h, sigma)
    var img = GrayImage(w: w, h: h)
    for i in 0..<(w * h) {
        let v = 225 - 170 * cov[i] + (r() + r() + r() - 1.5) * 2 * noise
        img.data[i] = UInt8(clamping: Int(v.rounded()))
    }
    return img
}

private func classify(_ kind: SeparatorKind, _ size: Double, _ sigma: Double, _ noise: Double, _ seed: UInt32) -> FoilVerdict {
    let img = glyph(kind, size, sigma, noise, seed)
    let blob = largestBlob(img, 6, 4, 42, 32, textH: 20)!
    return foilVerdict(matchSeparator(img, x: blob.x, y: blob.y, w: blob.w, h: blob.h)!)
}

final class SeparatorTests: XCTestCase {
    func testNcc() {
        let a = renderShape(20, 20, ShapeParams(kind: .star, cx: 10, cy: 10, size: 12))
        XCTAssertEqual(ncc(a, a), 1, accuracy: 1e-5)
        XCTAssertEqual(ncc(a, a.map { 200 - 90 * $0 }), -1, accuracy: 1e-5)
    }

    func testClearStarVsBullet() {
        for seed: UInt32 in 1...4 {
            for size in [11.0, 15] {
                XCTAssertEqual(classify(.star, size, 0.6, 8, seed), .foil)
                XCTAssertEqual(classify(.disc, size, 0.6, 8, seed), .nonfoil)
            }
            XCTAssertEqual(classify(.star, 15, 1, 10, seed), .foil)
            XCTAssertEqual(classify(.disc, 15, 1.5, 10, seed), .nonfoil)
        }
    }

    func testNeverWrongWay() {
        for noise in [5.0, 10] {
            for size in [8.0, 11, 15] {
                for sigma in [0.5, 1, 1.5, 2.2, 3] {
                    for seed: UInt32 in 1...2 {
                        let s = seed * 31 + UInt32(size)
                        XCTAssertNotEqual(classify(.star, size, sigma, noise, s), .nonfoil, "star \(size)px σ\(sigma)")
                        XCTAssertNotEqual(classify(.disc, size, sigma, noise, s), .foil, "disc \(size)px σ\(sigma)")
                    }
                }
            }
        }
    }

    func testHeavyBlurUnsure() {
        XCTAssertEqual(classify(.star, 11, 3, 10, 7), .unsure)
        XCTAssertEqual(classify(.disc, 11, 3, 10, 7), .unsure)
    }

    private func word(_ text: String, _ x0: Double, _ x1: Double, line: Int = 1) -> OcrWord {
        OcrWord(text: text, line: line, bbox: OcrBox(x0: x0, y0: 100, x1: x1, y1: 120))
    }

    func testSeparatorSpan() {
        var s = separatorSpan([word("0168", 0, 50, line: 0), word("DOM", 10, 70), word("EN", 100, 130)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 100])
        XCTAssertFalse(s.glued)
        s = separatorSpan([word("DOM", 10, 70), word("o", 78, 90), word("EN", 100, 130)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 100])
        s = separatorSpan([word("DOM", 10, 70), word("*", 78, 90), word("EN", 100, 130)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 100])
        s = separatorSpan([word("DOM*EN", 10, 130)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 90])
        XCTAssertTrue(s.glued)
        s = separatorSpan([word("DOM*", 10, 90), word("EN", 100, 130)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 100])
        XCTAssertTrue(s.glued)
        s = separatorSpan([word("DOM", 10, 70), word("*EN", 80, 140)], setCode: "DOM", lang: "EN")!
        XCTAssertEqual([s.x0, s.x1], [70, 100])
        XCTAssertTrue(s.glued)
        XCTAssertNil(separatorSpan([word("DOM", 10, 70), word("EN", 100, 130, line: 2)], setCode: "DOM", lang: "EN"))
        XCTAssertNil(separatorSpan([word("XYZ", 10, 70)], setCode: "DOM", lang: "EN"))
    }

    private func p(foil: Bool? = nil, unsure: Bool? = nil, shape: Bool? = nil) -> ParsedCollector {
        ParsedCollector(setCode: "DOM", setCandidates: ["dom"], numberCandidates: ["168"], lang: "EN", foil: foil, foilUnsure: unsure, foilByShape: shape)
    }

    func testMergeParsesFoil() {
        XCTAssertEqual(mergeParses([p(foil: false), p(foil: true, shape: true)]).foil, true)
        let m = mergeParses([p(foil: false, shape: true), p(foil: true, shape: true)])
        XCTAssertNil(m.foil)
        XCTAssertEqual(m.foilUnsure, true)
        let m2 = mergeParses([p(unsure: true), p(foil: false, shape: true)])
        XCTAssertEqual(m2.foil, false)
        XCTAssertEqual(m2.foilUnsure, false)
        XCTAssertEqual(mergeParses([p(unsure: true), p()]).foilUnsure, true)
    }

    func testFrameDiff() {
        let a = [UInt8](repeating: 100, count: 400)
        let b = a.enumerated().map { $0.offset % 7 == 0 ? $0.element + 20 : $0.element }
        XCTAssertEqual(frameDiff(a, a), 0)
        XCTAssertEqual(frameDiff(a, b), 20)
    }
}

// MARK: - The whole flow with a fake OCR engine and a fake Scryfall

private struct FakeReader: CaptureReader {
    var collectorTexts: [String]
    var titleText: String
    var titleConfidence = 90.0
    var passNames: [String] { (0..<collectorTexts.count).map { "p\($0)" } }

    func collector(pass: Int) async throws -> (OcrResult, GrayImage) {
        (OcrResult(text: collectorTexts[pass], confidence: 90), GrayImage(w: 4, h: 4, fill: 255))
    }

    func title() async throws -> OcrResult { OcrResult(text: titleText, confidence: titleConfidence) }
}

private struct FakeLookup: CardLookup {
    var cards: [ScryCard]

    func cardBySetNumber(_ set: String, _ number: String) async throws -> ScryCard? {
        cards.first { $0.set == set && $0.collectorNumber == number }
    }

    func cardNamedFuzzy(_ name: String, set: String?) async throws -> ScryCard? {
        cards.first { titleSimilarity(name, [$0.name]) >= 0.8 && (set == nil || $0.set == set) }
    }

    func printsOf(_ name: String) async throws -> [ScryCard] { cards.filter { $0.name == name } }
    func knownSetCodes() async -> Set<String> { Set(cards.map(\.set)) }
}

private let elves = ScryCard(id: "e1", name: "Llanowar Elves", set: "dom", collectorNumber: "168", finishes: ["nonfoil", "foil"], prices: ScryPrices(usd: "0.25"))
private let elder = ScryCard(id: "e2", name: "Fyndhorn Elder", set: "dom", collectorNumber: "188", finishes: ["nonfoil"])
private let reproach = ScryCard(id: "r1", name: "Teferi's Reproach", set: "frc", collectorNumber: "6", finishes: ["nonfoil"])
private let shark = ScryCard(id: "t1", name: "Shark", set: "tfrc", collectorNumber: "6", finishes: ["nonfoil", "foil"])
private let elvesM19 = ScryCard(id: "e3", name: "Llanowar Elves", set: "m19", collectorNumber: "314", finishes: ["nonfoil"])

final class RecognitionFlowTests: XCTestCase {
    func testSetNumberMatch() async {
        let rec = await recognize(reader: FakeReader(collectorTexts: ["0168 C\nDOM • EN Kev Walker"], titleText: "Llanowar Elves"),
                                  lookup: FakeLookup(cards: [elves, elder]))
        XCTAssertEqual(rec.status, .matched)
        XCTAssertEqual(rec.method, .setNumber)
        XCTAssertEqual(rec.card?.id, "e1")
        XCTAssertNil(rec.nameCheck)
    }

    func testNameCheckCatchesMisreadNumber() async {
        // 168 read as 188: the title names another card in the same set.
        let rec = await recognize(reader: FakeReader(collectorTexts: ["0188 C\nDOM • EN"], titleText: "Llanowar Elves"),
                                  lookup: FakeLookup(cards: [elves, elder]))
        XCTAssertEqual(rec.card?.id, "e2")
        XCTAssertEqual(rec.nameCheck?.read, "Llanowar Elves")
        XCTAssertEqual(rec.nameCheck?.alt?.id, "e1")
    }

    func testTokenFromTitle() async {
        // "T 0006 FRC": the number belongs to the set's token set; the title says which.
        let rec = await recognize(reader: FakeReader(collectorTexts: ["T 0006\nFRC • EN Caio Monteiro"], titleText: "SHARK"),
                                  lookup: FakeLookup(cards: [reproach, shark]))
        XCTAssertEqual(rec.card?.id, "t1")
        XCTAssertNil(rec.nameCheck)
    }

    func testSecondPassCombinesSetAndNumber() async {
        let rec = await recognize(reader: FakeReader(collectorTexts: ["0168 C\n~~", "~~\nDOM • EN"], titleText: "Llanowar Elves"),
                                  lookup: FakeLookup(cards: [elves]))
        XCTAssertEqual(rec.card?.id, "e1")
        XCTAssertEqual(rec.collectorOcr.count, 2)
    }

    func testTitleFallbackAndPicker() async {
        let rec = await recognize(reader: FakeReader(collectorTexts: ["~~", "~~"], titleText: "Llanowar Elves"),
                                  lookup: FakeLookup(cards: [elves, elvesM19]))
        XCTAssertEqual(rec.status, .choose)
        XCTAssertEqual(rec.candidates?.count, 2)
    }

    func testEmptyZone() async {
        let rec = await recognize(reader: FakeReader(collectorTexts: ["", ""], titleText: "", titleConfidence: 10), lookup: FakeLookup(cards: [elves]))
        XCTAssertEqual(rec.status, .failed)
        XCTAssertTrue(rec.empty)
    }

    func testFoilUnsureAsks() async {
        // No measurable glyph (blank image): unsure; the printing exists both ways, so the review asks.
        let rec = await recognize(reader: FakeReader(collectorTexts: ["0168 C\nDOM * EN"], titleText: "Llanowar Elves"),
                                  lookup: FakeLookup(cards: [elves]))
        XCTAssertEqual(rec.card?.id, "e1")
        XCTAssertNil(rec.foilRead)
        XCTAssertTrue(rec.needsFoilAnswer(rec.card))
    }
}

final class GeometryMotionSoundTests: XCTestCase {
    let quad: Quad = [Point(x: 100, y: 200), Point(x: 600, y: 180), Point(x: 640, y: 900), Point(x: 120, y: 920)]

    func testHomography() {
        let H = cardToImage(quad)!
        let pts = [H.apply(0, 0), H.apply(1, 0), H.apply(1, 1), H.apply(0, 1)]
        for (i, p) in pts.enumerated() {
            XCTAssertEqual(p.x, quad[i].x, accuracy: 1e-6)
            XCTAssertEqual(p.y, quad[i].y, accuracy: 1e-6)
        }
    }

    func testPixelDensity() {
        let rect: Quad = [Point(x: 0, y: 0), Point(x: 630, y: 0), Point(x: 630, y: 880), Point(x: 0, y: 880)]
        XCTAssertEqual(pixelsPerMm(cardToImage(rect)!, CardRect(u0: 0, v0: 0.9, u1: 0.5, v1: 1)), 10, accuracy: 1e-5)
    }

    func testConvexity() {
        XCTAssertTrue(isConvexQuad(quad))
        XCTAssertFalse(isConvexQuad([quad[0], quad[2], quad[1], quad[3]]))
    }

    func testOrderCardQuad() {
        // A landscape-lying card in the frame (long side horizontal): first edge must be a short side.
        let pts = [Point(x: 900, y: 200), Point(x: 100, y: 220), Point(x: 120, y: 800), Point(x: 880, y: 780)]
        let q = orderCardQuad(pts)
        XCTAssertTrue(isConvexQuad(q))
        let d = { (a: Point, b: Point) in hypot(a.x - b.x, a.y - b.y) }
        XCTAssertLessThan(d(q[0], q[1]), d(q[1], q[2]))
        XCTAssertEqual(flipQuad(flipQuad(q)), q)
    }

    func testWarpIdentity() {
        // Card square → 10×10 px region: warping the full card returns the image itself.
        var region = GrayRegion(data: [UInt8](repeating: 0, count: 100), w: 10, h: 10, offX: 0, offY: 0)
        for i in 0..<100 { region.data[i] = UInt8(i) }
        let H = cardToImage([Point(x: 0, y: 0), Point(x: 10, y: 0), Point(x: 10, y: 10), Point(x: 0, y: 10)])!
        let out = warpGray(region, H, CardRect(u0: 0.1, v0: 0.1, u1: 0.9, v1: 0.9), 8, 8)
        XCTAssertEqual(out.data[0], region.data[11])
        XCTAssertEqual(out.data[63], region.data[88])
    }

    func testChangedFraction() {
        let a = (0..<100).map { UInt8($0) }
        let b = a.map { $0 + 40 }
        XCTAssertEqual(changedFraction(a, b, 20), 1)
        XCTAssertEqual(changedFraction(a, b, 20, normalize: true), 0)
    }

    func testMotionCapturesAfterSettling() {
        let m = MotionDetector()
        var captures = 0
        m.onCapture = { captures += 1 }
        m.start()
        let empty = [UInt8](repeating: 30, count: 64)
        let card = (0..<64).map { UInt8($0 % 2 == 0 ? 200 : 30) }
        var t = 0.0
        for _ in 0..<3 { m.step(empty, now: t); t += 0.066 }
        m.step(card, now: t); t += 0.066
        XCTAssertEqual(m.state, .motion)
        for _ in 0..<10 { m.step(card, now: t); t += 0.066 }
        XCTAssertEqual(captures, 1)
        XCTAssertEqual(m.state, .idle)
        // Still the same card: no second capture.
        for _ in 0..<20 { m.step(card, now: t); t += 0.066 }
        XCTAssertEqual(captures, 1)
        m.pause()
        m.step(empty, now: t)
        XCTAssertEqual(m.state, .paused)
    }

    func testSoundPricesAndTiers() {
        func card(_ p: ScryPrices) -> ScryCard { ScryCard(id: "x", name: "x", set: "x", collectorNumber: "1", prices: p) }
        XCTAssertEqual(soundPrice(card(ScryPrices(usd: "0.5", eur: "3")), .nonfoil)?.value, 0.5)
        XCTAssertEqual(soundPrice(card(ScryPrices(usd: "0.5", usdFoil: "12")), .foil)?.value, 12)
        XCTAssertEqual(soundPrice(card(ScryPrices(eurFoil: "4")), .foil)?.currency, .EUR)
        XCTAssertNil(soundPrice(card(ScryPrices()), .nonfoil))
        // Only the enabled stores (Settings → Price sources); Card Kingdom from the daily extract.
        XCTAssertEqual(soundPrice(card(ScryPrices(usd: "0.5", eur: "3")), .nonfoil, sites: [.cardmarket, .cardkingdom])?.value, 3)
        XCTAssertEqual(soundPrice(card(ScryPrices(usd: "0.5", eur: "3")), .nonfoil, sites: [.cardkingdom], ck: 12)?.value, 12)
        XCTAssertNil(soundPrice(card(ScryPrices(usd: "0.5", eur: "3")), .nonfoil, sites: [.cardkingdom]))
        XCTAssertEqual(priceTier(0.99), .coin)
        XCTAssertEqual(priceTier(1), .cash)
        XCTAssertEqual(priceTier(10), .cash)
        XCTAssertEqual(priceTier(10.01), .jackpot)
        XCTAssertEqual(priceTier(nil), .none)
    }

    func testSynthRendersAudibleUnclippedSound() {
        var s = SoundSynth()
        for e in SoundEffect.allCases {
            let pcm = s.render(e)
            XCTAssertGreaterThan(pcm.count, 1000, e.rawValue)
            XCTAssertGreaterThan(pcm.map { abs($0) }.max() ?? 0, 0.02, e.rawValue)
            XCTAssertLessThanOrEqual(pcm.map { abs($0) }.max() ?? 0, 1, e.rawValue)
        }
    }

    func testQualityMetrics() {
        // Sharp black/white stripes: crisp and contrasty.
        var g = GrayImage(w: 40, h: 20)
        for y in 0..<20 { for x in 0..<40 { g.data[y * 40 + x] = (x / 4) % 2 == 0 ? 20 : 220 } }
        let q = measureQuality(g, pxPerMm: 10)
        XCTAssertEqual(q.levels.contrast, .good)
        XCTAssertEqual(q.levels.sharpness, .good)
        XCTAssertEqual(q.levels.resolution, .good)
    }
}

final class OcrAssemblyTests: XCTestCase {
    func testLinesAndWords() {
        func box(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double) -> OcrBox { OcrBox(x0: x0, y0: y0, x1: x1, y1: y1) }
        // Vision split the second line into two runs; the first run comes last.
        let frags = [
            OcrFragment(text: "Kev Walker", box: box(200, 52, 320, 80), confidence: 0.5, words: [("Kev", box(200, 52, 240, 80)), ("Walker", box(250, 52, 320, 80))]),
            OcrFragment(text: "0168 C", box: box(10, 10, 90, 38), confidence: 1, words: [("0168", box(10, 10, 70, 38)), ("C", box(80, 10, 90, 38))]),
            OcrFragment(text: "DOM • EN", box: box(10, 50, 150, 78), confidence: 1, words: [("DOM", box(10, 50, 70, 78)), ("•", box(80, 55, 90, 70)), ("EN", box(100, 50, 150, 78))]),
        ]
        let r = assembleOcr(frags)
        XCTAssertEqual(r.text, "0168 C\nDOM • EN Kev Walker")
        XCTAssertEqual(r.words.map(\.line), [0, 0, 1, 1, 1, 1, 1])
        XCTAssertEqual(r.confidence, 250.0 / 3, accuracy: 1e-9)
        XCTAssertEqual(wordRanges("  DOM •  EN ").map(\.0), ["DOM", "•", "EN"])
    }
}

/// Free scan: which detected card a tap picks.
final class PickCardTests: XCTestCase {
    /// An upright card 63 × 88 at (x, y) (top left), in pixels.
    private func card(_ x: Double, _ y: Double, w: Double = 63, h: Double = 88) -> Quad {
        [Point(x: x, y: y), Point(x: x + w, y: y), Point(x: x + w, y: y + h), Point(x: x, y: y + h)]
    }

    func testTapPicksTheCardUnderTheFinger() {
        let top = card(100, 0), middle = card(100, 100), bottom = card(100, 200)
        XCTAssertEqual(pickCard([top, middle, bottom], near: Point(x: 130, y: 150)), middle)
        XCTAssertEqual(pickCard([top, middle, bottom], near: Point(x: 130, y: 20)), top)
        XCTAssertEqual(pickCard([top, middle, bottom], near: Point(x: 130, y: 280)), bottom)
    }

    func testCardWinsOverABoxAroundSeveralCards() {
        let box = card(90, 0, w: 300, h: 300), one = card(100, 100)
        XCTAssertEqual(pickCard([box, one], near: Point(x: 120, y: 120)), one)
    }

    func testTapJustOffTheBorderStillCounts() {
        let a = card(100, 100), b = card(300, 100)
        XCTAssertEqual(pickCard([a, b], near: Point(x: 170, y: 140)), a, "7 px right of card a (a fifth of 63 is 12.6)")
    }

    /// Before: a tap beside every card fell back to the biggest card elsewhere (often the neighbour above or below).
    func testTapAwayFromEveryCardPicksNone() {
        let big = card(100, 0, w: 90, h: 126), small = card(100, 300)
        XCTAssertNil(pickCard([big, small], near: Point(x: 130, y: 200)))
    }

    func testWithoutATapTheBiggestCard() {
        let big = card(100, 0, w: 90, h: 126), small = card(100, 300)
        XCTAssertEqual(pickCard([small, big], near: nil), big)
        XCTAssertNil(pickCard([], near: nil))
    }

    func testDistanceToQuad() {
        let q = card(0, 0)
        XCTAssertEqual(distanceToQuad(q, Point(x: 10, y: 10)), 0)
        XCTAssertEqual(distanceToQuad(q, Point(x: 73, y: 10)), 10, accuracy: 1e-9)
        XCTAssertEqual(distanceToQuad(q, Point(x: 66, y: 92)), 5, accuracy: 1e-9)
    }
}
