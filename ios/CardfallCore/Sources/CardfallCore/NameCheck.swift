import Foundation

// Name check: after a card was found by set code + collector number, the title read by OCR is compared
// with the card's name. A clear mismatch means a misread number or set code (e.g. 168 → 188), so the
// review asks before the card is added. Port of src/namecheck.ts.

func nameLetters(_ s: String) -> [UInt8] {
    let folded = s.decomposedStringWithCanonicalMapping.unicodeScalars.filter { !(0x300...0x36F).contains($0.value) }
    return String(String.UnicodeScalarView(folded)).lowercased().unicodeScalars.compactMap { u in
        (u.value >= 97 && u.value <= 122) ? UInt8(u.value) : nil
    }
}

/// Edit distance of `needle` against the best-matching substring of `hay` (free start and end in `hay`):
/// junk read before or after the name (mana symbols, frame edges) costs nothing.
func substringDistance(_ needle: [UInt8], _ hay: [UInt8]) -> Int {
    let n = needle.count, m = hay.count
    var prev = [Int](repeating: 0, count: m + 1)
    if n == 0 { return 0 }
    for i in 1...n {
        var cur = [Int](repeating: 0, count: m + 1)
        cur[0] = i
        if m > 0 {
            for j in 1...m {
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (needle[i - 1] == hay[j - 1] ? 0 : 1))
            }
        }
        prev = cur
    }
    return prev.min() ?? 0
}

public func substringDistance(_ needle: String, _ hay: String) -> Int {
    substringDistance(Array(needle.utf8), Array(hay.utf8))
}

/// All names the card's title bar can show: the name, each face of a double-faced / split card.
public func cardNames(_ card: ScryCard) -> [String] {
    var names = [card.name] + card.name.components(separatedBy: " // ") + (card.cardFaces ?? []).map(\.name)
    if let p = card.printedName { names.append(p) }
    if let f = card.flavorName { names.append(f) }
    return unique(names)
}

/// 0…1: how well the read title matches the best of `names`. Junk around the read name is free; a read
/// shorter than the name (OCR lost a word) is searched for inside the name. A read under 40 % of the
/// name's length can't contradict it and counts as a match.
public func titleSimilarity(_ read: String, _ names: [String]) -> Double {
    let r = nameLetters(read)
    if r.isEmpty { return 0 }
    var best = 0.0
    for name in names {
        let n = nameLetters(name)
        if n.isEmpty { continue }
        let sim: Double
        if r.count >= n.count {
            sim = 1 - Double(substringDistance(n, r)) / Double(n.count)
        } else if Double(r.count) < 0.4 * Double(n.count) {
            sim = 1
        } else {
            sim = 1 - Double(substringDistance(r, n)) / Double(r.count)
        }
        best = max(best, sim)
    }
    return best
}

/// Below this the title clearly names another card.
public let NAME_MATCH = 0.6

/// Only titles read confidently and long enough are compared; otherwise there is nothing to check.
public func titleUsable(_ query: String, confidence: Double) -> Bool {
    confidence >= 50 && nameLetters(query).count >= 4
}
