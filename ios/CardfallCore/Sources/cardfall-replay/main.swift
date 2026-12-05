// Replays a Cardfall debug export (Scan log → Export) with Apple Vision, the way the iOS app reads the
// collector line, and scores it like the web app's Tesseract replay (scripts/replay.mjs).
//
//   swift run --package-path ios/CardfallCore cardfall-replay <export.json> [--json report.json] [--offline]
//
// macOS only (Vision). --offline skips Scryfall's set list (the export's own sets are always known).
// scripts/replay-compare.mjs puts this report next to the web one.

import CardfallCore
import CardfallVision
import Foundation

let args = Array(CommandLine.arguments.dropFirst())
let jsonOut = args.firstIndex(of: "--json").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
let offline = args.contains("--offline")
let input = args.enumerated().first { i, a in !a.hasPrefix("--") && (i == 0 || args[i - 1] != "--json") }?.element

func fail(_ msg: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data((msg + "\n").utf8))
    exit(code)
}

guard let input else { fail("usage: cardfall-replay <debug-export.json> [--json report.json] [--offline]") }

let export: ReplayExport
do {
    export = try JSONDecoder().decode(ReplayExport.self, from: Data(contentsOf: URL(fileURLWithPath: input)))
} catch {
    fail("cannot read \(input): \(error)")
}

let known: Set<String> = offline ? [] : await ScryfallClient(userAgent: "Cardfall-replay/1.0", defaults: UserDefaults(suiteName: "cardfall-replay") ?? .standard).knownSetCodes()
print("\(known.count) known set codes from Scryfall\(offline ? " (offline)" : "")")

let flag = { (foil: Bool, unsure: Bool) in unsure ? " ★?" : foil ? " ★" : "" }
let report: ReplayReport
do {
    report = try VisionReplay.run(export, knownSets: known) { r in
        let mark = { (ok: Bool?) in ok == nil ? "·" : ok! ? "✓" : "✗" }
        let truth = r.truth.map { "\($0.set.uppercased()) #\($0.number)\($0.foil ? " ★" : "")" } ?? "(no truth)"
        print("\(mark(r.setOk))\(mark(r.numberOk))\(mark(r.foilOk)) \(truth) ← \(r.read.set ?? "?") #\(r.read.number ?? "?")\(flag(r.read.foil, r.read.unsure)) · \(r.ms ?? 0) ms")
    }
} catch {
    fail("Vision failed: \(error)", code: 1)
}

let s = report.summary
let pct = { (n: Int) in s.withTruth > 0 ? "\(Int((Double(n) * 100 / Double(s.withTruth)).rounded()))%" : "—" }
print("")
print("\(s.entries) scans replayed with Vision, \(s.withTruth) with a known card")
print("set \(pct(s.set)) · number \(pct(s.number)) · both \(pct(s.both)) · foil \(pct(s.foil))")
let c = s.foilConfusion
print("foil: \(c.tp) found, \(c.fn) missed, \(c.fp) false alarms, \(c.tn) correct non-foil, \(c.unsure) asked")
let ev = { (xs: [Double]) in xs.isEmpty ? "—" : xs.map { String(format: "%.2f", $0) }.joined(separator: " ") }
print("star evidence foil:     \(ev(s.evidence.foil))")
print("star evidence non-foil: \(ev(s.evidence.nonfoil))")
let wrong = report.rows.filter { $0.truth != nil && !($0.setOk == true && $0.numberOk == true && $0.foilOk == true) }
if !wrong.isEmpty { print("\n\(wrong.count) misread:") }
for r in wrong {
    let t = r.truth!
    print("- \(t.set.uppercased()) #\(t.number)\(t.foil ? " ★" : "") read as \(r.read.set ?? "?") #\(r.read.number ?? "?")\(flag(r.read.foil, r.read.unsure))")
    for x in r.texts { print("    \(x.replacingOccurrences(of: "\n", with: " / "))") }
}

if let jsonOut {
    let enc = JSONEncoder()
    enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    do {
        try enc.encode(report).write(to: URL(fileURLWithPath: jsonOut))
    } catch {
        fail("cannot write \(jsonOut): \(error)", code: 1)
    }
}
