import Foundation

// Scan log: every capture with its outcome and OCR debug data, for tuning on real cards.
// The debug export keeps the web app's field names where they exist, so the same analysis applies.
// Port of src/session.ts.

public struct CardSummary: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var set: String
    public var setName: String
    public var number: String
    public var rarity: String
    public var finishes: [String]
    public var image: String?
    public var imageSmall: String?

    public init(_ card: ScryCard) {
        id = card.id
        name = card.name
        set = card.set
        setName = card.setName
        number = card.collectorNumber
        rarity = card.rarity
        finishes = card.finishes
        image = card.image(.normal)
        imageSmall = card.image(.small)
    }
}

public struct ScanEntry: Codable, Identifiable, Sendable {
    public struct OcrSummary: Codable, Sendable {
        public var collector: [OcrPass]
        public var title: String?
        public var titleQuery: String?
    }

    public struct OcrPass: Codable, Sendable {
        public var pass: String
        public var text: String
        public var confidence: Int
    }

    public struct ParsedSummary: Codable, Sendable {
        public var set: String?
        public var number: String?
        public var lang: String?
        public var rarity: String?
        public var separator: String?
    }

    public struct QualitySummary: Codable, Sendable {
        public var sharpness: Double
        public var contrast: Int
        public var glare: Double
        public var pxPerMm: Double
        public var overall: String
    }

    public struct NameCheckSummary: Codable, Sendable {
        public var read: String
        public var similarity: Double
        public var alt: String?
    }

    /// Base64 PNG crops (data URLs, like the web export).
    public struct Crops: Codable, Sendable {
        public var collector: String?
        public var collectorOcr: String?
        public var title: String?

        public init(collector: String? = nil, collectorOcr: String? = nil, title: String? = nil) {
            self.collector = collector
            self.collectorOcr = collectorOcr
            self.title = title
        }
    }

    public var id: String
    /// Milliseconds since 1970 (as in the web export).
    public var time: Double
    public var status: RecognitionStatus
    public var method: RecognitionMethod?
    public var card: CardSummary?
    public var finish: Finish
    public var foilRead: Bool?
    public var foilUnsure: Bool?
    public var nameCheck: NameCheckSummary?
    public var prices: [String: String?]?
    /// True once the user corrected set/number/foil/printing.
    public var edited = false
    /// Inventory copy created from this scan (for undo).
    public var inventory: CopyHandle?
    /// JPEG data URL of the card zone.
    public var thumb: String
    public var crops: Crops
    public var ocr: OcrSummary
    public var parsed: ParsedSummary
    public var quality: QualitySummary?
    public var log: [String]
    public var ms: Int
    public var error: String?

    public init(id: String, thumb: String, crops: Crops, rec r: Recognition, time: Date = Date()) {
        self.id = id
        self.time = (time.timeIntervalSince1970 * 1000).rounded()
        status = r.status
        method = r.method
        card = r.card.map(CardSummary.init)
        finish = r.finish
        foilRead = r.foilRead
        foilUnsure = r.foilUnsure ? true : nil
        nameCheck = r.nameCheck.map { NameCheckSummary(read: $0.read, similarity: $0.similarity, alt: $0.alt?.name) }
        prices = r.card.map { Self.prices($0, r.finish) }
        self.thumb = thumb
        self.crops = crops
        ocr = OcrSummary(
            collector: r.collectorOcr.map { OcrPass(pass: $0.pass ?? "", text: $0.text, confidence: Int($0.confidence.rounded())) },
            title: r.titleOcr?.text, titleQuery: r.titleQuery
        )
        parsed = ParsedSummary(set: r.parsed.setCode, number: r.parsed.collectorNumber, lang: r.parsed.lang, rarity: r.parsed.rarity, separator: r.parsed.separator)
        quality = r.quality.map {
            QualitySummary(sharpness: ($0.sharpness * 1000).rounded() / 1000, contrast: $0.contrast, glare: ($0.glare * 10000).rounded() / 10000,
                           pxPerMm: ($0.pxPerMm * 100).rounded() / 100, overall: $0.overall.rawValue)
        }
        log = r.log
        ms = r.ms
        error = r.error
    }

    static func prices(_ c: ScryCard, _ f: Finish) -> [String: String?] {
        let p = c.prices.forFinish(f)
        return ["eur": p.eur, "usd": p.usd]
    }

    /// Applies the review's final card + finish.
    public mutating func apply(card c: ScryCard?, finish f: Finish, edited e: Bool, method m: RecognitionMethod?) {
        card = c.map(CardSummary.init)
        if c != nil { status = .matched }
        finish = f
        prices = c.map { Self.prices($0, f) }
        edited = edited || e
        method = m
    }
}

public struct ScanStats: Sendable {
    public var total = 0, matched = 0, setNumber = 0, name = 0, choose = 0, failed = 0, edited = 0
}

public func scanStats(_ entries: [ScanEntry]) -> ScanStats {
    var s = ScanStats()
    for e in entries {
        s.total += 1
        if e.status == .matched { s.matched += 1 }
        if e.status == .choose { s.choose += 1 }
        if e.status == .failed { s.failed += 1 }
        if e.method == .setNumber { s.setNumber += 1 }
        if e.method == .name { s.name += 1 }
        if e.edited { s.edited += 1 }
    }
    return s
}

/// The debug export: everything incl. OCR crops, plus the setup (device, camera, settings, read regions).
public struct DebugExport: Encodable {
    public var app = "cardfall"
    public var platform = "ios"
    public var version: String
    public var exportedAt = isoNow()
    public var userAgent: String
    public var context: [String: String]
    public var settings: Settings
    public var calibration: Calibration?
    public var entries: [ScanEntry]

    public init(version: String, userAgent: String, context: [String: String], settings: Settings, calibration: Calibration?, entries: [ScanEntry]) {
        self.version = version
        self.userAgent = userAgent
        self.context = context
        self.settings = settings
        self.calibration = calibration
        self.entries = entries
    }
}
