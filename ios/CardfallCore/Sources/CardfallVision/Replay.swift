import CardfallCore
import Foundation

// Replay of a debug export with Vision: re-runs the iOS collector passes on each stored collector crop and
// scores the result against the scan's final card (the user's corrections are the truth). Same rules and the
// same JSON shape as the web app's Tesseract replay (src/replay.ts), so the two can be compared row by row.

/// The parts of a debug export (web or iOS) the replay needs. Unknown fields are ignored, so stripped
/// fixtures (tuning/) and full exports both load.
public struct ReplayExport: Decodable, Sendable {
    public struct Card: Decodable, Sendable {
        public var set: String
        public var number: String
    }

    public struct Crops: Decodable, Sendable {
        public var collector: String?
    }

    public struct Entry: Decodable, Sendable {
        public var id: String
        public var status: String?
        public var card: Card?
        public var finish: String?
        public var crops: Crops?
    }

    public var version: String?
    public var entries: [Entry]

    private enum CodingKeys: String, CodingKey { case version, entries }

    /// `{ "entries": [...] }` or a bare array of entries (the web replay takes both).
    public init(from decoder: Decoder) throws {
        if let entries = try? [Entry](from: decoder) {
            self.entries = entries
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decodeIfPresent(String.self, forKey: .version)
        entries = try c.decode([Entry].self, forKey: .entries)
    }
}

public struct ReplayRow: Codable, Sendable {
    public struct Truth: Codable, Sendable {
        public var set: String
        public var number: String
        public var foil: Bool
    }

    public struct Read: Codable, Sendable {
        public var set: String?
        public var number: String?
        public var foil: Bool
        public var unsure: Bool
    }

    public var id: String
    public var truth: Truth?
    public var read: Read
    public var setOk: Bool?
    public var numberOk: Bool?
    public var foilOk: Bool?
    /// Template evidence per pass (> 0 star, < 0 bullet).
    public var evidence: [Double]
    public var texts: [String]
    public var separator: [String]
    /// OCR time of all passes (Vision only; the web report has none).
    public var ms: Int?
}

public struct ReplaySummary: Codable, Sendable {
    public struct Confusion: Codable, Sendable {
        public var tp = 0, fp = 0, fn = 0, tn = 0, unsure = 0
    }

    public struct Evidence: Codable, Sendable {
        public var foil: [Double] = []
        public var nonfoil: [Double] = []
    }

    public var entries = 0
    public var withTruth = 0
    public var set = 0
    public var number = 0
    public var both = 0
    public var foil = 0
    public var foilConfusion = Confusion()
    public var evidence = Evidence()
}

public struct ReplayReport: Codable, Sendable {
    public var engine = "vision"
    public var done = true
    public var summary: ReplaySummary
    public var rows: [ReplayRow]
}

public enum VisionReplay {
    /// The truth of an entry: its final card when the scan ended matched. The List cards are read as their
    /// original printing, so `plst` "DOM-168" counts as DOM #168.
    public static func truth(_ e: ReplayExport.Entry) -> ReplayRow.Truth? {
        guard let c = e.card, e.status == "matched" else { return nil }
        let foil = (e.finish ?? "nonfoil") != "nonfoil"
        if c.set == "plst" {
            let parts = c.number.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
            return .init(set: parts[0].lowercased(), number: parts.dropFirst().joined(separator: "-"), foil: foil)
        }
        return .init(set: c.set, number: c.number, foil: foil)
    }

    /// Replays one entry, or nil when it has no readable collector crop.
    public static func row(_ e: ReplayExport.Entry, knownSets: Set<String>) throws -> ReplayRow? {
        guard let url = e.crops?.collector, let raw = GrayImage(dataURL: url) else { return nil }
        var passes: [CollectorPass] = []
        var ms = 0
        for i in VisionCollector.passNames.indices {
            let (ocr, shape) = try VisionCollector.read(raw, pass: i)
            ms += ocr.ms
            passes.append(readCollectorPass(ocr, shapeImage: shape, knownSets: knownSets))
        }
        let merged = mergeParses(passes.map(\.parsed))
        let t = truth(e)
        let read = ReplayRow.Read(set: merged.setCandidates.first, number: merged.numberCandidates.first, foil: merged.foil ?? false,
                                  unsure: merged.foilUnsure == true && merged.foil == nil)
        return ReplayRow(
            id: e.id, truth: t, read: read,
            setOk: t.map { read.set == $0.set },
            numberOk: t.map { read.number == $0.number },
            // An unsure read is asked, not saved wrong: counted apart, not as an error.
            foilOk: t.map { read.unsure || read.foil == $0.foil },
            evidence: passes.compactMap(\.evidence),
            texts: passes.map { "[\($0.ocr.pass ?? "") \(Int($0.ocr.confidence.rounded()))%] \($0.ocr.text)" },
            separator: passes.map(\.separator),
            ms: ms
        )
    }

    public static func summarize(_ rows: [ReplayRow]) -> ReplaySummary {
        let scored = rows.filter { $0.truth != nil }
        let decided = scored.filter { !$0.read.unsure }
        var s = ReplaySummary()
        s.entries = rows.count
        s.withTruth = scored.count
        s.set = scored.filter { $0.setOk == true }.count
        s.number = scored.filter { $0.numberOk == true }.count
        s.both = scored.filter { $0.setOk == true && $0.numberOk == true }.count
        s.foil = scored.filter { $0.foilOk == true && !$0.read.unsure }.count
        s.foilConfusion.tp = decided.filter { $0.truth!.foil && $0.read.foil }.count
        s.foilConfusion.fp = decided.filter { !$0.truth!.foil && $0.read.foil }.count
        s.foilConfusion.fn = decided.filter { $0.truth!.foil && !$0.read.foil }.count
        s.foilConfusion.tn = decided.filter { !$0.truth!.foil && !$0.read.foil }.count
        s.foilConfusion.unsure = scored.count - decided.count
        s.evidence.foil = scored.filter { $0.truth!.foil }.flatMap(\.evidence).sorted()
        s.evidence.nonfoil = scored.filter { !$0.truth!.foil }.flatMap(\.evidence).sorted()
        return s
    }

    /// Replays every entry with a collector crop. `knownSets` should be Scryfall's set list; the export's own
    /// sets are always added (offline fallback, as in the web replay).
    public static func run(_ export: ReplayExport, knownSets: Set<String>, onRow: (ReplayRow) -> Void = { _ in }) throws -> ReplayReport {
        var known = knownSets
        for e in export.entries { if let c = e.card { known.insert(c.set) } }
        var rows: [ReplayRow] = []
        for e in export.entries {
            guard let r = try row(e, knownSets: known) else { continue }
            rows.append(r)
            onRow(r)
        }
        return ReplayReport(summary: summarize(rows), rows: rows)
    }
}
