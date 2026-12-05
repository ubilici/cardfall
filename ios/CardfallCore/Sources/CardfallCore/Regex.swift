import Foundation

/// Small wrapper around NSRegularExpression with JavaScript-like helpers (the parser is a port of the
/// web app's TypeScript and keeps its regular expressions).
public struct Rx: @unchecked Sendable {
    public let re: NSRegularExpression

    public init(_ pattern: String, caseInsensitive: Bool = false) {
        // Patterns are compile-time constants: a bad one is a programming error.
        re = try! NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : [])
    }

    private func range(_ s: String) -> NSRange { NSRange(s.startIndex..<s.endIndex, in: s) }

    /// `re.test(s)`
    public func test(_ s: String) -> Bool {
        re.firstMatch(in: s, options: [], range: range(s)) != nil
    }

    private func groups(_ m: NSTextCheckingResult, in s: String) -> [String?] {
        (0..<m.numberOfRanges).map { i in
            let r = m.range(at: i)
            guard r.location != NSNotFound, let rr = Range(r, in: s) else { return nil }
            return String(s[rr])
        }
    }

    /// `re.exec(s)`: full match + groups (nil = group did not take part).
    public func exec(_ s: String) -> [String?]? {
        guard let m = re.firstMatch(in: s, options: [], range: range(s)) else { return nil }
        return groups(m, in: s)
    }

    /// `s.matchAll(re)`
    public func all(_ s: String) -> [[String?]] {
        re.matches(in: s, options: [], range: range(s)).map { groups($0, in: s) }
    }

    /// `s.replace(re /g, template)`; the template uses `$1` for groups.
    public func replace(_ s: String, with template: String) -> String {
        re.stringByReplacingMatches(in: s, options: [], range: range(s), withTemplate: template)
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Lines as JavaScript's `split(/\r?\n/)` would give them (blank lines included).
    var jsLines: [String] {
        replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    }
}

/// Order-preserving de-duplication (`[...new Set(xs)]`).
func unique<T: Hashable>(_ xs: [T]) -> [T] {
    var seen = Set<T>()
    return xs.filter { seen.insert($0).inserted }
}
