import Foundation

// Recognition flow for one capture: collector-line OCR passes → parse → foil separator shape → Scryfall
// set/number lookup → name check; fallback: title OCR → fuzzy name → printing picker.
// The OCR engine (Apple Vision in the app) is injected, so the whole flow is unit-tested with fakes.
// Port of src/recognize.ts.

public struct OcrBox: Codable, Equatable, Sendable {
    public var x0: Double
    public var y0: Double
    public var x1: Double
    public var y1: Double

    public init(x0: Double, y0: Double, x1: Double, y1: Double) {
        self.x0 = x0
        self.y0 = y0
        self.x1 = x1
        self.y1 = y1
    }
}

public struct OcrWord: Codable, Equatable, Sendable {
    public var text: String
    public var line: Int
    /// In pixels of the image the shape check runs on (top-left origin).
    public var bbox: OcrBox

    public init(text: String, line: Int, bbox: OcrBox) {
        self.text = text
        self.line = line
        self.bbox = bbox
    }
}

public struct OcrResult: Codable, Equatable, Sendable {
    public var text: String
    /// 0–100 (Vision's 0–1 confidence × 100).
    public var confidence: Double
    public var words: [OcrWord]
    public var ms: Int
    public var pass: String?

    public init(text: String, confidence: Double, words: [OcrWord] = [], ms: Int = 0, pass: String? = nil) {
        self.text = text
        self.confidence = confidence
        self.words = words
        self.ms = ms
        self.pass = pass
    }
}

public struct SeparatorRead: Equatable, Sendable {
    /// Decided finish; nil when unsure or not measurable.
    public var foil: Bool?
    /// A glyph was measured but it could be either (blur, tiny glyph): ask the user.
    public var unsure = false
    public var note: String
    /// Template evidence (> 0 star, < 0 bullet).
    public var evidence: Double?
}

public struct SeparatorSpan: Equatable, Sendable {
    public var x0: Double
    public var x1: Double
    public var y0: Double
    public var y1: Double
    public var glued: Bool
}

private let ALNUM_CHAR = Rx("[A-Za-z0-9]")
private let NON_ALNUM = Rx("[^A-Za-z0-9]")
private let SYMBOL_THEN_ALNUM = Rx("^[^A-Za-z0-9]+[A-Za-z0-9]")

/// x-range of the separator between the set code and the language code, from the OCR word boxes.
/// Handles OCR gluing the glyph to a word ("MOM*", "MOM*EN", "*EN"): positions inside a word are
/// estimated from its character count.
public func separatorSpan(_ words: [OcrWord], setCode: String, lang: String) -> SeparatorSpan? {
    let setUp = setCode.uppercased()
    guard let si = words.firstIndex(where: { $0.text.uppercased().hasPrefix(setUp) }) else { return nil }
    let sw = words[si]
    let swLen = Double(max(1, sw.text.count))
    let cw = (sw.bbox.x1 - sw.bbox.x0) / swLen
    let rest = String(sw.text.dropFirst(setUp.count))
    let x0 = rest.isEmpty ? sw.bbox.x1 : sw.bbox.x0 + Double(setUp.count) * cw
    var x1: Double
    var y0 = sw.bbox.y0, y1 = sw.bbox.y1
    let restUp = rest.uppercased()
    let langUp = lang.uppercased()
    let langAt: Int = {
        guard let r = restUp.range(of: langUp, options: .backwards) else { return -1 }
        return restUp.distance(from: restUp.startIndex, to: r.lowerBound)
    }()
    if !rest.isEmpty && langAt > 0 && langAt + lang.count == rest.count {
        // "MOM*EN": everything in one word.
        x1 = sw.bbox.x0 + Double(setUp.count + langAt) * cw
    } else {
        // The language word is the next word with ≥ 2 letters/digits after the set code (OCR may garble it:
        // "EN" → "BN", "85"); symbol words in between are the separator itself.
        guard let lw = words[(si + 1)...].first(where: { $0.line == sw.line && NON_ALNUM.replace($0.text, with: "").count >= 2 }) else { return nil }
        let lead: Int = {
            guard let r = lw.text.rangeOfCharacter(from: CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")) else { return -1 }
            return lw.text.distance(from: lw.text.startIndex, to: r.lowerBound)
        }()
        x1 = lw.bbox.x0 + (lead > 0 ? Double(lead) * (lw.bbox.x1 - lw.bbox.x0) / Double(lw.text.count) : 0)
        y0 = min(y0, lw.bbox.y0)
        y1 = max(y1, lw.bbox.y1)
    }
    let glued = !rest.isEmpty || words[(si + 1)...].contains { $0.line == sw.line && SYMBOL_THEN_ALNUM.test($0.text) }
    if x1 - x0 < 2 { return nil }
    return SeparatorSpan(x0: x0, x1: x1, y0: y0, y1: y1, glued: glued)
}

private func fmt(_ v: Double, _ d: Int) -> String { String(format: "%.\(d)f", v) }

/// Classifies the glyph between set code and language (• non-foil, ★ foil): the largest dark blob there
/// is matched against rendered star and bullet templates. OCR often drops or garbles this glyph.
public func separatorFromShape(_ img: GrayImage, _ ocr: OcrResult, _ p: ParsedCollector) -> SeparatorRead {
    guard let setCode = p.setCode, let lang = p.lang else { return SeparatorRead(note: "separator: no set/lang") }
    guard let span = separatorSpan(ocr.words, setCode: setCode, lang: lang) else {
        return SeparatorRead(unsure: true, note: "separator: not found between set code and language")
    }
    let textH = span.y1 - span.y0
    // Glued words: the estimated edges may cut letters; slivers touching the edge are ignored by largestBlob.
    let m = span.glued ? textH * 0.15 : -2
    let blob = largestBlob(img, span.x0 - m, span.y0 - 2, span.x1 + m, span.y1 + 2, textH: textH)
    guard let blob, blob.relSize >= 0.2, blob.relSize <= 1.2 else {
        return SeparatorRead(unsure: true, note: "separator: no glyph (\(blob.map { fmt($0.relSize, 2) } ?? "-"))")
    }
    let desc = "separator\(span.glued ? " (glued)" : ""): \(blob.w)×\(blob.h)px, \(fmt(blob.relSize, 2))×text, fill \(fmt(blob.fill, 2))"
    guard let match = matchSeparator(img, x: blob.x, y: blob.y, w: blob.w, h: blob.h) else {
        return SeparatorRead(unsure: true, note: "\(desc) → unsure")
    }
    let ev = "★ \(fmt(match.star, 3)) • \(fmt(match.disc, 3)) evidence \(fmt(match.evidence, 2))"
    switch foilVerdict(match) {
    case .unsure: return SeparatorRead(unsure: true, note: "\(desc), \(ev) → unsure", evidence: match.evidence)
    case .foil: return SeparatorRead(foil: true, note: "\(desc), \(ev) → ★ foil", evidence: match.evidence)
    case .nonfoil: return SeparatorRead(foil: false, note: "\(desc), \(ev) → • non-foil", evidence: match.evidence)
    }
}

/// Best parse out of several OCR passes: prefer one with both set and number.
public func mergeParses(_ parses: [ParsedCollector]) -> ParsedCollector {
    guard !parses.isEmpty else { return ParsedCollector() }
    func score(_ p: ParsedCollector) -> Int { (p.setCandidates.isEmpty ? 0 : 2) + (p.numberCandidates.isEmpty ? 0 : 2) + (p.lang == nil ? 0 : 1) }
    let sorted = parses.enumerated().sorted { a, b in
        let (sa, sb) = (score(a.element), score(b.element))
        return sa != sb ? sa > sb : a.offset < b.offset
    }.map(\.element)
    var best = sorted[0]
    for p in sorted.dropFirst() {
        if best.setCandidates.isEmpty && !p.setCandidates.isEmpty {
            best.setCandidates = p.setCandidates
            best.setCode = p.setCode
        }
        if best.numberCandidates.isEmpty && !p.numberCandidates.isEmpty {
            best.numberCandidates = p.numberCandidates
            best.collectorNumber = p.collectorNumber
        }
        if best.rarity == nil { best.rarity = p.rarity }
        if best.lang == nil { best.lang = p.lang }
    }
    // Foil: shape reads beat OCR-text guesses; passes that disagree leave it to the user.
    let shape = parses.filter { $0.foilByShape == true && $0.foil != nil }
    let reads = (shape.isEmpty ? parses : shape).compactMap(\.foil)
    best.foilByShape = !shape.isEmpty
    if reads.contains(true) && reads.contains(false) {
        best.foil = nil
        best.foilUnsure = true
    } else {
        best.foil = reads.first
        best.foilUnsure = best.foil == nil && parses.contains { $0.foilUnsure == true }
    }
    return best
}

public struct CollectorPass: Sendable {
    public var ocr: OcrResult
    public var parsed: ParsedCollector
    public var separator: String
    public var evidence: Double?
    public var notes: [String]
}

/// Parse + separator shape for one collector OCR pass (`shapeImage` = dark-on-light, word boxes in its pixels).
public func readCollectorPass(_ r: OcrResult, shapeImage: GrayImage, knownSets: Set<String>, detectFoil: Bool = true) -> CollectorPass {
    var p = parseCollectorText(r.text, knownSets: knownSets)
    let sep = separatorFromShape(shapeImage, r, p)
    if let f = sep.foil {
        p.foil = f
        p.foilByShape = true
    } else if sep.unsure && p.foil != true {
        // Unclear glyph: a weak OCR guess ("." / "e" for •) must not decide it; an explicit ★ may.
        p.foil = nil
        p.foilUnsure = true
    }
    if !detectFoil {
        p.foil = false
        p.foilUnsure = false
    }
    let foilText = p.foil.map { String($0) } ?? (p.foilUnsure == true ? "unsure" : "?")
    let notes = [
        "OCR[\(r.pass ?? "")] \(r.ms) ms, conf \(Int(r.confidence.rounded())): \(jsonString(r.text))",
        "  \(sep.note)",
        "  → set \(p.setCode ?? "?") [\(p.setCandidates.joined(separator: ","))] # \(p.collectorNumber ?? "?") lang \(p.lang ?? "?") foil \(foilText)",
    ]
    return CollectorPass(ocr: r, parsed: p, separator: sep.note, evidence: sep.evidence, notes: notes)
}

func jsonString(_ s: String) -> String {
    guard let d = try? JSONEncoder().encode(s), let out = String(data: d, encoding: .utf8) else { return "\"\(s)\"" }
    return out
}

// MARK: - The flow

/// OCR for one capture. The app implements it with Apple Vision on rectified crops.
public protocol CaptureReader: Sendable {
    /// Names of the collector passes, in the order they are tried (e.g. ["gray", "binary"]).
    var passNames: [String] { get }
    /// OCR of collector pass `i`, plus the dark-on-light image its word boxes refer to (for the ★/• check).
    func collector(pass: Int) async throws -> (OcrResult, GrayImage)
    func title() async throws -> OcrResult
}

public enum RecognitionStatus: String, Codable, Sendable { case matched, choose, failed }
public enum RecognitionMethod: String, Codable, Sendable {
    case setNumber = "set-number", name, manual, picked
}

public struct NameCheckResult: Codable, Equatable, Sendable {
    public var read: String
    public var similarity: Double
    /// The card the title names (same set), if found.
    public var alt: ScryCard?
}

public struct Recognition: Codable, Sendable {
    public var status: RecognitionStatus = .failed
    public var method: RecognitionMethod?
    public var card: ScryCard?
    public var candidates: [ScryCard]?
    public var finish: Finish = .nonfoil
    /// Foil as read from the separator (nil = not readable).
    public var foilRead: Bool?
    /// The separator was there but ★ vs • was unclear: ask the user if the printing exists both ways.
    public var foilUnsure = false
    /// Set/number match whose title reads as another card: confirm before adding.
    public var nameCheck: NameCheckResult?
    public var parsed = ParsedCollector()
    public var collectorOcr: [OcrResult] = []
    public var titleOcr: OcrResult?
    public var titleQuery: String?
    public var quality: Quality?
    public var log: [String] = []
    public var ms = 0
    public var error: String?
    /// No text at all: probably no card in the zone. Logged, but no review window.
    public var empty = false

    public init() {}

    /// Does the review have to ask "Foil?" for this card?
    public func needsFoilAnswer(_ card: ScryCard?) -> Bool {
        guard let card else { return false }
        return foilUnsure && hasBothFinishes(card)
    }
}

/// Runs the recognition flow for one capture.
public func recognize(reader: CaptureReader, lookup: CardLookup, detectFoil: Bool = true, quality: Quality? = nil) async -> Recognition {
    let t0 = Date()
    let elapsed = { Int(Date().timeIntervalSince(t0) * 1000) }
    var rec = Recognition()
    rec.quality = quality
    let knownSets = await lookup.knownSetCodes()
    var parses: [ParsedCollector] = []
    let passCount = reader.passNames.count

    func runPass(_ i: Int) async throws -> ParsedCollector {
        let (r, img) = try await reader.collector(pass: i)
        var ocr = r
        ocr.pass = reader.passNames[i]
        let res = readCollectorPass(ocr, shapeImage: img, knownSets: knownSets, detectFoil: detectFoil)
        rec.collectorOcr.append(ocr)
        rec.log += res.notes
        parses.append(res.parsed)
        rec.parsed = mergeParses(parses)
        return res.parsed
    }

    // Title OCR, at most once per capture: name check after a set/number match, or the fallback search.
    // Started while Scryfall is being asked, so it mostly runs in the shadow of the network request.
    var titleTask: Task<OcrResult, Error>?
    var titleDone: (OcrResult, String)?
    func startTitle() {
        if titleTask == nil { titleTask = Task { try await reader.title() } }
    }
    func readTitle() async throws -> (OcrResult, String) {
        if let titleDone { return titleDone }
        startTitle()
        let tr = try await titleTask!.value
        let query = cleanTitle(tr.text)
        rec.titleOcr = tr
        rec.titleQuery = query
        rec.log.append("Title OCR \(tr.ms) ms, conf \(Int(tr.confidence.rounded())): \(jsonString(tr.text)) → \"\(query)\"")
        titleDone = (tr, query)
        return (tr, query)
    }

    func lookupBySetNumber(_ p: ParsedCollector) async throws -> ScryCard? {
        var tries = 0
        // Rarity "T": a token, numbered in the set's token set (FRC → TFRC).
        let sets = p.rarity == "T" ? unique(p.setCandidates.prefix(2).flatMap { $0.hasPrefix("t") ? [$0] : ["t" + $0, $0] }) : p.setCandidates
        for set in sets.prefix(3) {
            for num in p.numberCandidates.prefix(2) {
                if tries >= 5 { return nil }
                tries += 1
                let card = try await lookup.cardBySetNumber(set, num)
                rec.log.append("Scryfall /cards/\(set)/\(num) → \(card?.name ?? "not found")")
                if let card { return card }
            }
        }
        return nil
    }

    /// Set/number match: does the title agree? A token whose title names it (same set + number in the set's
    /// token set, e.g. "T 0006 FRC" = TFRC #6) replaces the match; any other clear mismatch (misread number
    /// or set) is asked about.
    func checkName(_ card: ScryCard) async -> ScryCard? {
        do {
            let (tr, query) = try await readTitle()
            if let lang = rec.parsed.lang, let code = PRINTED_LANGS[lang], code != "en" {
                rec.log.append("Name check skipped: printed in \(lang).")
                return nil
            }
            if !titleUsable(query, confidence: tr.confidence) {
                rec.log.append("Name check skipped: title not read clearly.")
                return nil
            }
            let sim = titleSimilarity(query, cardNames(card))
            rec.log.append("Name check: \"\(query)\" vs \"\(card.name)\" → \(Int((sim * 100).rounded()))%")
            if sim >= NAME_MATCH { return nil }
            if !card.set.hasPrefix("t") {
                let tokenSet = "t" + card.set
                let token = try? await lookup.cardBySetNumber(tokenSet, card.collectorNumber)
                let tokenSim = token.map { titleSimilarity(query, cardNames($0)) } ?? 0
                rec.log.append("Scryfall /cards/\(tokenSet)/\(card.collectorNumber) → " + (token.map { "\($0.name) (\(Int((tokenSim * 100).rounded()))%)" } ?? "not found"))
                if let token, tokenSim >= NAME_MATCH {
                    rec.log.append("  → token")
                    return token
                }
            }
            // The title probably names the right card: look for it in the same set.
            let alt = try? await lookup.cardNamedFuzzy(query, set: card.set)
            let altOk = alt.map { $0.id != card.id && titleSimilarity(query, cardNames($0)) >= NAME_MATCH } ?? false
            rec.log.append("  mismatch → asking" + (altOk ? "; title search in \(card.set.uppercased()) → \(alt!.name) #\(alt!.collectorNumber)" : ""))
            rec.nameCheck = NameCheckResult(read: query, similarity: sim, alt: altOk ? alt! : nil)
        } catch {
            rec.log.append("Name check failed: \(error.localizedDescription)")
        }
        return nil
    }

    func finish(_ matched: ScryCard, _ method: RecognitionMethod) async -> Recognition {
        var card = matched
        if method == .setNumber, let token = await checkName(matched) { card = token }
        let both = hasBothFinishes(card)
        // Matched after one pass but the star/bullet was unclear: the other pass may settle it.
        if both && rec.parsed.foilUnsure == true && parses.count < passCount {
            rec.log.append("Foil unclear: reading the separator once more.")
            let prev = rec.parsed
            if (try? await runPass(parses.count)) != nil {
                // Keep set/number of the match; only the foil read may change.
                var kept = prev
                kept.foil = rec.parsed.foil
                kept.foilUnsure = rec.parsed.foilUnsure
                kept.foilByShape = rec.parsed.foilByShape
                rec.parsed = kept
            } else {
                rec.parsed = prev
            }
        }
        rec.card = card
        rec.method = method
        rec.status = .matched
        rec.finish = finishFor(card, foil: rec.parsed.foil)
        rec.foilRead = rec.parsed.foil
        // Kept even for single-finish printings: the review may still switch to another printing.
        rec.foilUnsure = detectFoil && rec.parsed.foil == nil && rec.parsed.foilUnsure == true
        if rec.foilUnsure && both { rec.log.append("Foil: unsure → asking.") }
        rec.ms = elapsed()
        return rec
    }

    do {
        for i in 0..<passCount {
            let p = try await runPass(i)
            if !p.setCandidates.isEmpty && !p.numberCandidates.isEmpty {
                startTitle()
                if let card = try await lookupBySetNumber(p) { return await finish(card, .setNumber) }
            }
        }
        // Combination of the passes (e.g. set from one, number from the other).
        if !rec.parsed.setCandidates.isEmpty && !rec.parsed.numberCandidates.isEmpty
            && parses.allSatisfy({ $0.setCandidates.isEmpty || $0.numberCandidates.isEmpty }) {
            if let card = try await lookupBySetNumber(rec.parsed) { return await finish(card, .setNumber) }
        }
        if let lang = rec.parsed.lang, PRINTED_LANGS[lang] != "en" {
            rec.log.append("Printed language \(lang): using the English printing for prices.")
        }

        // --- 2. Title fallback ------------------------------------------------------------
        let (tr, query) = try await readTitle()
        // Nothing readable anywhere: most likely no card in the zone (stack removed, a hand, …).
        func markIfEmpty() {
            let collectorConf = rec.collectorOcr.map(\.confidence).max() ?? 0
            let noParse = rec.parsed.setCandidates.isEmpty && (rec.parsed.numberCandidates.isEmpty || collectorConf < 40)
            let collectorText = rec.collectorOcr.contains { Rx("[A-Za-z0-9]{3,}").test($0.text) }
            let titleWeak = tr.confidence < 45 || query.filter({ $0.isASCII && $0.isLetter }).count < 3
            if noParse && titleWeak && (!collectorText || collectorConf < 40) {
                rec.empty = true
                rec.log.append("No card text found (collector conf \(Int(collectorConf.rounded())), title conf \(Int(tr.confidence.rounded()))) — probably an empty zone.")
            }
        }
        if query.filter({ $0.isASCII && $0.isLetter }).count < 3 {
            rec.log.append("Title too short to search.")
            markIfEmpty()
            rec.ms = elapsed()
            return rec
        }
        let knownSet = rec.parsed.setCandidates.first { knownSets.contains($0) }
        if let knownSet {
            let named = try await lookup.cardNamedFuzzy(query, set: knownSet)
            rec.log.append("Scryfall fuzzy \"\(query)\" in \(knownSet) → \(named?.name ?? "not found")")
            if let named { return await finish(named, .name) }
        }
        let named = try await lookup.cardNamedFuzzy(query, set: nil)
        rec.log.append("Scryfall fuzzy \"\(query)\" → \(named?.name ?? "not found")")
        guard let named else {
            markIfEmpty()
            rec.ms = elapsed()
            return rec
        }

        // --- 3. Which printing? -----------------------------------------------------------
        let prints = try await lookup.printsOf(named.name)
        rec.log.append("\(prints.count) printings of \(named.name)")
        var narrowed = prints
        if let num = rec.parsed.collectorNumber {
            let byNum = prints.filter { $0.collectorNumber == num }
            if !byNum.isEmpty { narrowed = byNum }
            rec.log.append("  filtered by #\(num): \(byNum.count)")
        }
        if narrowed.count <= 1 { return await finish(narrowed.first ?? named, .name) }
        rec.status = .choose
        rec.card = named
        rec.candidates = Array(narrowed.prefix(60))
        rec.method = .name
        rec.finish = finishFor(named, foil: rec.parsed.foil)
        rec.foilRead = rec.parsed.foil
        rec.foilUnsure = detectFoil && rec.parsed.foil == nil && rec.parsed.foilUnsure == true
    } catch {
        rec.error = error.localizedDescription
        rec.log.append("Error: \(rec.error!)")
    }
    rec.ms = elapsed()
    return rec
}
