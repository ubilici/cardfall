import Foundation

/// One recognised text run (a Vision observation): text, box and per-word boxes in image pixels (top-left origin).
public struct OcrFragment: Sendable {
    public var text: String
    public var box: OcrBox
    /// 0–1
    public var confidence: Double
    public var words: [(text: String, box: OcrBox)]

    public init(text: String, box: OcrBox, confidence: Double, words: [(text: String, box: OcrBox)]) {
        self.text = text
        self.box = box
        self.confidence = confidence
        self.words = words
    }
}

/// Groups fragments into lines (top → bottom, left → right) and produces the text the parser expects
/// ("0123 R\nDOM • EN Artist") plus numbered word boxes for the separator shape check.
public func assembleOcr(_ fragments: [OcrFragment], ms: Int = 0) -> OcrResult {
    let sorted = fragments.filter { !$0.text.trimmed.isEmpty }.sorted { ($0.box.y0 + $0.box.y1) < ($1.box.y0 + $1.box.y1) }
    var lines: [[OcrFragment]] = []
    for f in sorted {
        let mid = (f.box.y0 + f.box.y1) / 2
        let h = f.box.y1 - f.box.y0
        if let last = lines.last, let ref = last.first {
            let refMid = (ref.box.y0 + ref.box.y1) / 2
            let refH = ref.box.y1 - ref.box.y0
            if abs(mid - refMid) < 0.5 * max(h, refH) {
                lines[lines.count - 1].append(f)
                continue
            }
        }
        lines.append([f])
    }
    var text: [String] = []
    var words: [OcrWord] = []
    for (li, line) in lines.enumerated() {
        let ordered = line.sorted { $0.box.x0 < $1.box.x0 }
        text.append(ordered.map(\.text).joined(separator: " "))
        for f in ordered {
            for w in f.words { words.append(OcrWord(text: w.text, line: li, bbox: w.box)) }
        }
    }
    let conf = sorted.isEmpty ? 0 : sorted.map(\.confidence).reduce(0, +) / Double(sorted.count) * 100
    return OcrResult(text: text.joined(separator: "\n"), confidence: conf, words: words, ms: ms)
}

/// Splits a string into whitespace-separated words with their character ranges.
public func wordRanges(_ s: String) -> [(String, Range<String.Index>)] {
    var out: [(String, Range<String.Index>)] = []
    var start: String.Index?
    var i = s.startIndex
    while i < s.endIndex {
        if s[i].isWhitespace {
            if let st = start { out.append((String(s[st..<i]), st..<i)) }
            start = nil
        } else if start == nil {
            start = i
        }
        i = s.index(after: i)
    }
    if let st = start { out.append((String(s[st..<s.endIndex]), st..<s.endIndex)) }
    return out
}
