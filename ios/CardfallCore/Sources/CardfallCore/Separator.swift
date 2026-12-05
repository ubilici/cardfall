import Foundation

// Foil separator classifier: tells the glyph between set code and language apart — "•" (non-foil) vs
// "★" (foil) — by matching it against rendered templates (several sizes, blurs and sub-pixel shifts),
// compared by normalised cross-correlation. Port of src/separator.ts.

public enum SeparatorKind: Sendable { case star, disc }

private let STAR_INNER = 0.382
private let STAR_BOX_W = 2 * sin(72 * Double.pi / 180)
private let STAR_BOX_H = 1 + cos(36 * Double.pi / 180)

private func starPolygon(_ cx: Double, _ cy: Double, _ R: Double, inner: Double, rot: Double) -> [(Double, Double)] {
    let oy = cy + R * (1 - STAR_BOX_H / 2)
    return (0..<10).map { i in
        let a = -Double.pi / 2 + rot + Double(i) * Double.pi / 5
        let r = i % 2 == 1 ? R * inner : R
        return (cx + r * cos(a), oy + r * sin(a))
    }
}

private func inPolygon(_ x: Double, _ y: Double, _ poly: [(Double, Double)]) -> Bool {
    var inside = false
    var j = poly.count - 1
    for i in 0..<poly.count {
        let (xi, yi) = poly[i], (xj, yj) = poly[j]
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi { inside.toggle() }
        j = i
    }
    return inside
}

public struct ShapeParams: Sendable {
    public var kind: SeparatorKind
    public var cx: Double
    public var cy: Double
    /// Glyph bounding-box height in pixels.
    public var size: Double
    public var inner: Double?
    public var rot: Double?

    public init(kind: SeparatorKind, cx: Double, cy: Double, size: Double, inner: Double? = nil, rot: Double? = nil) {
        self.kind = kind
        self.cx = cx
        self.cy = cy
        self.size = size
        self.inner = inner
        self.rot = rot
    }
}

/// Ink coverage (0…1) of a shape on a w×h grid, 4×4 supersampled.
public func renderShape(_ w: Int, _ h: Int, _ s: ShapeParams) -> [Double] {
    var out = [Double](repeating: 0, count: w * h)
    let SS = 4
    let test: (Double, Double) -> Bool
    let bx0: Double, bx1: Double, by0: Double, by1: Double
    switch s.kind {
    case .disc:
        let r = s.size / 2
        test = { x, y in (x - s.cx) * (x - s.cx) + (y - s.cy) * (y - s.cy) <= r * r }
        (bx0, bx1, by0, by1) = (s.cx - r, s.cx + r, s.cy - r, s.cy + r)
    case .star:
        let R = s.size / STAR_BOX_H
        let poly = starPolygon(s.cx, s.cy, R, inner: s.inner ?? STAR_INNER, rot: s.rot ?? 0)
        test = { x, y in inPolygon(x, y, poly) }
        (bx0, bx1, by0, by1) = (s.cx - R * 1.1, s.cx + R * 1.1, s.cy - R * 1.1, s.cy + R * 1.1)
    }
    let x0 = max(0, Int(bx0.rounded(.down))), x1 = min(w, Int(bx1.rounded(.up)) + 1)
    let y0 = max(0, Int(by0.rounded(.down))), y1 = min(h, Int(by1.rounded(.up)) + 1)
    if x0 >= x1 || y0 >= y1 { return out }
    for y in y0..<y1 {
        for x in x0..<x1 {
            var n = 0
            for j in 0..<SS {
                for i in 0..<SS where test(Double(x) + (Double(i) + 0.5) / Double(SS), Double(y) + (Double(j) + 0.5) / Double(SS)) { n += 1 }
            }
            out[y * w + x] = Double(n) / Double(SS * SS)
        }
    }
    return out
}

/// Separable Gaussian blur (clamped edges). sigma ≤ 0.2 returns the input.
public func gaussianBlur(_ src: [Double], _ w: Int, _ h: Int, _ sigma: Double) -> [Double] {
    if sigma <= 0.2 { return src }
    let rad = max(1, Int((sigma * 3).rounded(.up)))
    var k = (-rad...rad).map { exp(-Double($0 * $0) / (2 * sigma * sigma)) }
    let sum = k.reduce(0, +)
    k = k.map { $0 / sum }
    var tmp = [Double](repeating: 0, count: w * h)
    var out = [Double](repeating: 0, count: w * h)
    for y in 0..<h {
        for x in 0..<w {
            var v = 0.0
            for i in -rad...rad { v += k[i + rad] * src[y * w + min(w - 1, max(0, x + i))] }
            tmp[y * w + x] = v
        }
    }
    for y in 0..<h {
        for x in 0..<w {
            var v = 0.0
            for i in -rad...rad { v += k[i + rad] * tmp[min(h - 1, max(0, y + i)) * w + x] }
            out[y * w + x] = v
        }
    }
    return out
}

/// Normalised cross-correlation of two equally sized arrays (−1…1; 0 when one is flat).
public func ncc(_ a: [Double], _ b: [Double]) -> Double {
    let n = Double(a.count)
    let ma = a.reduce(0, +) / n, mb = b.reduce(0, +) / n
    var sab = 0.0, saa = 0.0, sbb = 0.0
    for i in 0..<a.count {
        let da = a[i] - ma, db = b[i] - mb
        sab += da * db
        saa += da * da
        sbb += db * db
    }
    return saa > 0 && sbb > 0 ? sab / (saa * sbb).squareRoot() : 0
}

public struct TemplateMatch: Sendable {
    /// Best NCC against a ★ template / a • template.
    public var star: Double
    public var disc: Double
    /// Star-vs-disc evidence: > 0 looks like a star; near 0 = can't tell.
    public var evidence: Double
}

private let SIGMAS = [0, 0.7, 1.3, 2.1, 3.0]
private let SCALES = [0.95, 1.1, 1.3]
private let SHIFTS = [-1.0, 0, 1]

/// Matches the glyph whose (thresholded) bounding box is `box` against ★ and • templates.
public func matchSeparator(_ img: GrayImage, x bx: Int, y by: Int, w bw: Int, h bh: Int) -> TemplateMatch? {
    let size = Double(max(bw, bh))
    let m = max(2, Int((size * 0.35).rounded()))
    let x0 = max(0, bx - m), y0 = max(0, by - m)
    let x1 = min(img.w, bx + bw + m), y1 = min(img.h, by + bh + m)
    let w = x1 - x0, h = y1 - y0
    if w < 4 || h < 4 { return nil }
    var patch = [Double](repeating: 0, count: w * h)
    for y in 0..<h {
        for x in 0..<w { patch[y * w + x] = 255 - Double(img.data[(y0 + y) * img.w + x0 + x]) }
    }
    let cx = Double(bx - x0) + Double(bw) / 2, cy = Double(by - y0) + Double(bh) / 2
    var best: [SeparatorKind: Double] = [.star: -1, .disc: -1]
    for kind in [SeparatorKind.star, .disc] {
        // A thresholded blurry star loses its tips: its box is smaller than the glyph.
        let base = kind == .star ? max(Double(bh), Double(bw) * STAR_BOX_H / STAR_BOX_W) : size
        for sc in SCALES {
            for dy in SHIFTS {
                for dx in SHIFTS {
                    let t = renderShape(w, h, ShapeParams(kind: kind, cx: cx + dx * 0.75, cy: cy + dy * 0.75, size: base * sc))
                    for sg in SIGMAS {
                        let v = ncc(patch, gaussianBlur(t, w, h, sg))
                        if v > best[kind]! { best[kind] = v }
                    }
                }
            }
        }
    }
    let star = best[.star]!, disc = best[.disc]!
    let evidence = (star * star - disc * disc) / max(0.01, 1 - pow(max(star, disc), 2))
    return TemplateMatch(star: star, disc: disc, evidence: evidence)
}

public enum FoilVerdict: Sendable { case foil, nonfoil, unsure }

/// Evidence needed either way; in between (heavy blur, tiny glyph) the user is asked.
public let FOIL_EVIDENCE = 0.5

public func foilVerdict(_ m: TemplateMatch) -> FoilVerdict {
    m.evidence >= FOIL_EVIDENCE ? .foil : m.evidence <= -FOIL_EVIDENCE ? .nonfoil : .unsure
}
