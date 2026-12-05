import Foundation

// Parser for the bottom-left collector info of Magic cards (M15 frame and newer), e.g.
//   "123/280 R"            "0123 R"           "R 0123"
//   "DOM • EN  ✎ Artist"   "MOM ★ EN ✎ Artist"
// OCR output is noisy, so everything here is tolerant and produces ranked candidates.
// A port of the web app's src/parse.ts (kept behaviour-identical, same unit tests).

/// Printed language code → Scryfall language code.
public let PRINTED_LANGS: [String: String] = [
    "EN": "en", "DE": "de", "FR": "fr", "IT": "it", "ES": "es", "SP": "es", "PT": "pt", "JP": "ja", "JA": "ja",
    "KO": "ko", "KR": "ko", "RU": "ru", "CS": "zhs", "CT": "zht", "PH": "ph",
]

private let RARITIES: Set<String> = ["C", "U", "R", "M", "S", "L", "T", "P"]
// Only an explicit star counts: OCR often reads a plain bullet as '*', so '*' stays 'unknown'.
private let FOIL_SEPARATORS = Rx("[★☆✱✶✷✸]")
private let NONFOIL_SEPARATORS = Rx("[•·∙●◦.,\\-–_°oOeE]")

public struct ParsedCollector: Codable, Equatable, Sendable {
    /// Set code exactly as read (uppercase), if any.
    public var setCode: String?
    /// Scryfall set codes to try (lowercase), best first.
    public var setCandidates: [String] = []
    /// Printed collector number with leading zeros stripped, e.g. "123".
    public var collectorNumber: String?
    /// Scryfall collector numbers to try, best first.
    public var numberCandidates: [String] = []
    public var printedTotal: Int?
    public var rarity: String?
    /// Printed language code, e.g. "EN".
    public var lang: String?
    /// nil = separator not readable.
    public var foil: Bool?
    /// Set by the separator shape check: a glyph is there but ★ vs • is unclear.
    public var foilUnsure: Bool?
    /// The foil flag comes from the separator shape check (not from the OCR text).
    public var foilByShape: Bool?
    public var separator: String?

    public init(
        setCode: String? = nil, setCandidates: [String] = [], collectorNumber: String? = nil, numberCandidates: [String] = [],
        lang: String? = nil, foil: Bool? = nil, foilUnsure: Bool? = nil, foilByShape: Bool? = nil
    ) {
        self.setCode = setCode
        self.setCandidates = setCandidates
        self.collectorNumber = collectorNumber
        self.numberCandidates = numberCandidates
        self.lang = lang
        self.foil = foil
        self.foilUnsure = foilUnsure
        self.foilByShape = foilByShape
    }
}

struct Token {
    let text: String
    let alnum: Bool
    let line: Int
}

private let TOKEN_RX = Rx("[A-Za-z0-9]+|[^\\sA-Za-z0-9]+")
private let ALNUM_RX = Rx("^[A-Za-z0-9]+$")
private let HAS_LETTER = Rx("[A-Za-z]")

func tokenize(_ text: String) -> [Token] {
    var tokens: [Token] = []
    let lines = text.jsLines.map { $0.trimmed }.filter { !$0.isEmpty }
    for (li, line) in lines.enumerated() {
        for m in TOKEN_RX.all(line) {
            let t = m[0] ?? ""
            tokens.append(Token(text: t, alnum: ALNUM_RX.test(t), line: li))
        }
    }
    return tokens
}

/// Character confusions typical for OCR on small uppercase print.
private let CONFUSIONS: [Character: [Character]] = [
    "O": ["0", "D", "Q"], "0": ["O", "D"], "D": ["O", "0"], "Q": ["O"],
    "I": ["1", "L", "T"], "1": ["I", "L"], "L": ["1", "I"],
    "Z": ["2"], "2": ["Z"], "S": ["5"], "5": ["S"], "G": ["6", "C"], "6": ["G"], "B": ["8"], "8": ["B"],
    "A": ["4"], "4": ["A"], "T": ["7", "I"], "7": ["T"], "C": ["G", "O"], "U": ["V"], "V": ["U"],
    "M": ["N"], "N": ["M", "H"], "H": ["N"], "E": ["F"], "F": ["E"], "P": ["R"], "R": ["P"], "K": ["X"], "X": ["K"],
    "W": ["V"],
]

/// Variants of a set code with up to `maxSubs` character substitutions, ordered by substitution count.
public func setCodeVariants(_ code: String, maxSubs: Int = 2) -> [String] {
    var seen: Set<String> = [code]
    var frontier = [code]
    var ordered = [code]
    for _ in 0..<maxSubs {
        var next: [String] = []
        for c in frontier {
            let chars = Array(c)
            for i in chars.indices {
                for alt in CONFUSIONS[chars[i]] ?? [] {
                    var v = chars
                    v[i] = alt
                    let s = String(v)
                    if seen.insert(s).inserted {
                        next.append(s)
                        ordered.append(s)
                    }
                }
            }
        }
        frontier = next
    }
    return ordered
}

/// Fix letters that OCR commonly puts into digit strings.
public func digitsFromOcr(_ s: String) -> String {
    String(s.map { ch -> Character in
        switch ch {
        case "O", "o", "D", "Q": return "0"
        case "I", "l", "|": return "1"
        case "S", "s": return "5"
        case "B": return "8"
        case "Z": return "2"
        case "G": return "6"
        default: return ch
        }
    })
}

private let LEADING_ZEROS = Rx("^0+(?=\\d)")
func stripZeros(_ n: String) -> String { LEADING_ZEROS.replace(n, with: "") }

private let DIGITISH = Rx("^[0-9OoDIlSBZG]+$")
func isDigitish(_ s: String) -> Bool {
    guard DIGITISH.test(s) else { return false }
    let digits = s.filter { $0.isASCII && $0.isNumber }.count
    return digits >= 1 && Double(digits) / Double(s.count) >= 0.5
}

private let FUZZY_EN = Rx("^[E8B3F][NMH5]$")
/// OCR often garbles the tiny language code ("EN" → "BN", "8N", "85", "EM"). Directly after a set code
/// such look-alikes are accepted as English.
func fuzzyLang(_ text: String) -> String? {
    let up = text.uppercased()
    if PRINTED_LANGS[up] != nil && up.count == 2 { return up }
    if FUZZY_EN.test(up) { return "EN" }
    return nil
}

private func isSetLike(_ t: Token) -> Bool {
    t.alnum && t.text.count >= 3 && t.text.count <= 5 && HAS_LETTER.test(t.text)
}

private let SEP_LETTER = Rx("^[eEoO]$")

/// Set code when no language code was read: scores 3–5 character tokens. The set code starts its line in
/// the modern frame and is followed by the separator (• / ★, often read as * or +) or the language.
/// Exact known sets beat OCR-corrected look-alikes; tokens further right (artist name) lose.
private func findSetIndex(_ tokens: [Token], _ used: Set<Int>, _ knownSets: Set<String>?) -> Int {
    var best = -1
    var bestScore = 0
    let hasKnown = !(knownSets?.isEmpty ?? true)
    for (i, t) in tokens.enumerated() {
        if used.contains(i) || !isSetLike(t) { continue }
        let up = t.text.uppercased()
        var score = 0
        if let known = knownSets, hasKnown {
            if known.contains(up.lowercased()) {
                score += 3
            } else if setCodeVariants(up, maxSubs: 1).contains(where: { known.contains($0.lowercased()) }) {
                score += 1
            } else {
                continue
            }
        }
        let lineAlnum = tokens.indices.filter { tokens[$0].line == t.line && tokens[$0].alnum }
        let pos = lineAlnum.firstIndex(of: i) ?? 0
        if pos == 0 { score += 3 } else { score -= min(3, pos) }
        if i + 1 < tokens.count {
            let next = tokens[i + 1]
            if next.line == t.line && (!next.alnum || fuzzyLang(next.text) != nil || SEP_LETTER.test(next.text)) { score += 2 }
        }
        if t.line == tokens[tokens.count - 1].line { score += 1 }
        // Without a set list only a clearly positioned token counts.
        if !hasKnown && score < 5 { continue }
        if score > bestScore {
            bestScore = score
            best = i
        }
    }
    return bestScore >= 3 ? best : -1
}

private func findLangIndex(_ tokens: [Token]) -> Int {
    // Prefer the last language-looking token that has a plausible set code before it.
    var k = tokens.count - 1
    while k >= 1 {
        let t = tokens[k]
        if t.alnum && PRINTED_LANGS[t.text.uppercased()] != nil && t.text.count == 2 {
            var j = k - 1
            while j >= max(0, k - 3) {
                let s = tokens[j]
                if s.line != t.line { break }
                if isSetLike(s) { return k }
                j -= 1
            }
        }
        k -= 1
    }
    return -1
}

private let LANG_ALT = "(EN|DE|FR|IT|ES|PT|JP|KO|RU|CS|CT|PH)(?=$|[A-Z][a-z]|[^A-Za-z])"
private let GLUED = Rx("^([A-Z0-9]{3,5}?)([EOeo])?" + LANG_ALT)
private let GLUED_LEN: [Int: Rx] = [
    3: Rx("^([A-Z0-9]{3})([EOeo])?" + LANG_ALT),
    4: Rx("^([A-Z0-9]{4})([EOeo])?" + LANG_ALT),
    5: Rx("^([A-Z0-9]{5})([EOeo])?" + LANG_ALT),
]
private let UPPER = Rx("[A-Z]")
private let SLASH = Rx("([0-9OoDIlSBZ]{1,4})\\s*/\\s*([0-9OoDIlSBZ]{1,4})")
private let NUMBER_TOKEN = Rx("^([0-9OoDIlSBZG]{1,5})([a-zA-Z]?)$")
private let NEW_STYLE_NUMBER = Rx("^0\\d{3}$")
private let ALL_DIGITS = Rx("^\\d+$")

private func applySeparator(_ sep: String, to result: inout ParsedCollector) {
    result.separator = sep
    if FOIL_SEPARATORS.test(sep) {
        result.foil = true
    } else if NONFOIL_SEPARATORS.test(sep) {
        result.foil = false
    }
}

public func parseCollectorText(_ text: String, knownSets: Set<String>? = nil) -> ParsedCollector {
    let tokens = tokenize(text)
    var result = ParsedCollector()
    var used = Set<Int>()
    let hasKnown = !(knownSets?.isEmpty ?? true)

    // --- Set code + language + foil separator -------------------------------------------
    var setIdx = -1
    let langIdx = findLangIndex(tokens)
    if langIdx >= 0 {
        result.lang = tokens[langIdx].text.uppercased()
        used.insert(langIdx)
        var between: [String] = []
        var j = langIdx - 1
        while j >= max(0, langIdx - 3) {
            let s = tokens[j]
            if isSetLike(s) {
                setIdx = j
                break
            }
            between.insert(s.text, at: 0)
            j -= 1
        }
        let sep = between.joined()
        if !sep.isEmpty { applySeparator(sep, to: &result) }
    } else {
        // Glued form, e.g. "DOMeEN", "DOMEN", "DOMENKevWalker" (OCR lost the spaces/bullet).
        var k = tokens.count - 1
        while k >= 0 {
            defer { k -= 1 }
            if !tokens[k].alnum { continue }
            let text = tokens[k].text
            var m = GLUED.exec(text)
            // With a set list, prefer the split whose set code is known.
            if m != nil, hasKnown, let known = knownSets {
                var all: [[String?]] = []
                for len in 3...5 { if let mm = GLUED_LEN[len]!.exec(text) { all.append(mm) } }
                if let pick = all.first(where: { mm in setCodeVariants(mm[1] ?? "", maxSubs: 1).contains { known.contains($0.lowercased()) } }) {
                    m = pick
                }
            }
            if let m, let code = m[1], UPPER.test(code) {
                result.lang = m[3]
                result.setCode = code
                if let sep = m[2] {
                    result.separator = sep
                    result.foil = false
                }
                setIdx = k
                break
            }
        }
    }
    if setIdx < 0 && result.setCode == nil {
        setIdx = findSetIndex(tokens, used, knownSets)
        if setIdx >= 0 {
            // Language + separator right after the set code, tolerating OCR look-alikes.
            var between: [String] = []
            var k = setIdx + 1
            while k < tokens.count && tokens[k].line == tokens[setIdx].line && k <= setIdx + 3 {
                let t = tokens[k]
                if t.alnum, let lang = fuzzyLang(t.text) {
                    result.lang = lang
                    used.insert(k)
                    break
                }
                if t.alnum && !SEP_LETTER.test(t.text) { break }
                between.append(t.text)
                k += 1
            }
            let sep = between.joined()
            if !sep.isEmpty && result.lang != nil { applySeparator(sep, to: &result) }
        }
    }
    if setIdx >= 0 {
        used.insert(setIdx)
        if result.setCode == nil { result.setCode = tokens[setIdx].text.uppercased() }
    }

    // --- Collector number ---------------------------------------------------------------
    let lines = text.jsLines.map { $0.trimmed }.filter { !$0.isEmpty }
    var slash: [String?]? = nil
    for l in lines {
        if let m = SLASH.exec(l), isDigitish(m[1] ?? "") {
            slash = m
            break
        }
    }
    var numberTokenIdx = -1
    var suffix = ""
    if let slash {
        let num = slash[1] ?? ""
        result.collectorNumber = stripZeros(digitsFromOcr(num))
        if let total = Int(digitsFromOcr(slash[2] ?? "")) { result.printedTotal = total }
        numberTokenIdx = tokens.firstIndex(where: { $0.text == num }) ?? -1
    } else {
        var best = -1
        var bestScore = Int.min
        for (i, t) in tokens.enumerated() {
            if !t.alnum || used.contains(i) { continue }
            guard let m = NUMBER_TOKEN.exec(t.text), let digits = m[1], isDigitish(digits) else { continue }
            var score = 0
            if NEW_STYLE_NUMBER.test(digitsFromOcr(digits)) { score += 3 } // newer sets: "0123"
            if ALL_DIGITS.test(digits) { score += 2 } // read cleanly as digits
            let neighbours = [i - 1, i + 1].filter { $0 >= 0 && $0 < tokens.count && tokens[$0].line == t.line }.map { tokens[$0] }
            if neighbours.contains(where: { $0.alnum && $0.text.count == 1 && RARITIES.contains($0.text.uppercased()) }) { score += 2 }
            if setIdx >= 0 && t.line < tokens[setIdx].line { score += 1 } // number line is above set line
            if setIdx >= 0 && t.line == tokens[setIdx].line && i > setIdx { continue } // artist area / garbled language code
            if score > bestScore {
                bestScore = score
                best = i
            }
        }
        if best >= 0 {
            numberTokenIdx = best
            let m = NUMBER_TOKEN.exec(tokens[best].text)!
            result.collectorNumber = stripZeros(digitsFromOcr(m[1] ?? ""))
            if let s = m[2], !s.isEmpty {
                if RARITIES.contains(s) && s == s.uppercased() {
                    result.rarity = s
                } else {
                    suffix = s.lowercased()
                }
            }
        }
    }
    if numberTokenIdx >= 0 {
        used.insert(numberTokenIdx)
        // star right after the number = promo/foil-only marker
        if numberTokenIdx + 1 < tokens.count {
            let after = tokens[numberTokenIdx + 1]
            if !after.alnum && after.line == tokens[numberTokenIdx].line && FOIL_SEPARATORS.test(after.text) && slash == nil {
                if suffix.isEmpty { suffix = "★" }
            }
        }
    }

    // --- Rarity -------------------------------------------------------------------------
    if result.rarity == nil && numberTokenIdx >= 0 {
        let line = tokens[numberTokenIdx].line
        for i in [numberTokenIdx + 1, numberTokenIdx - 1, numberTokenIdx + 2, numberTokenIdx + 3] {
            guard i >= 0 && i < tokens.count else { continue }
            let t = tokens[i]
            if t.line == line && t.alnum && t.text.count == 1 && RARITIES.contains(t.text.uppercased()) {
                result.rarity = t.text.uppercased()
                break
            }
        }
    }

    // --- Candidates ---------------------------------------------------------------------
    if let code = result.setCode {
        let variants = setCodeVariants(code.uppercased()).map { $0.lowercased() }
        let known = hasKnown ? variants.filter { knownSets!.contains($0) } : []
        result.setCandidates = known.isEmpty ? [code.lowercased()] : known
    }
    if let base = result.collectorNumber {
        result.numberCandidates = unique(suffix.isEmpty ? [base] : [base + suffix, base])
    }
    return result
}

private let TWO_LETTERS = Rx("[A-Za-z]{2,}")
private let TITLE_JUNK = Rx("[^A-Za-z0-9',\\- ]+")
private let SPACES = Rx("\\s+")
private let LEADING_NON_LETTERS = Rx("^[^A-Za-z]+")
private let TRAILING_SHORT = Rx("(\\s+[A-Za-z0-9]{1,2})+$")
private let LOWER_PAIR = Rx("[a-z]{2}")

/// Cleans OCR output of the title line into a query for Scryfall's fuzzy name search.
public func cleanTitle(_ text: String) -> String {
    let letterCount = { (s: String) in s.filter { $0.isASCII && $0.isLetter }.count }
    var line = ""
    var bestCount = -1
    for l in text.jsLines.map({ $0.trimmed }) where TWO_LETTERS.test(l) {
        let n = letterCount(l)
        if n > bestCount {
            bestCount = n
            line = l
        }
    }
    var s = TITLE_JUNK.replace(line, with: " ")
    s = SPACES.replace(s, with: " ").trimmed
    s = LEADING_NON_LETTERS.replace(s, with: "")
    // Drop trailing mana-symbol junk ("Wrath of God 2W"), but not a real short word ("of", "is").
    if let m = TRAILING_SHORT.exec(s), let tail = m[0], !LOWER_PAIR.test(tail) {
        s = String(s.dropLast(tail.count))
    }
    return s.trimmed
}
