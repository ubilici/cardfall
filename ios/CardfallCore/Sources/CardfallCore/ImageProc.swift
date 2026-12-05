import Foundation

// Grayscale image processing on plain byte buffers: perspective warp, OCR normalisation, quality
// metrics, blob analysis. Port of src/imageproc.ts (the camera's luma plane replaces RGBA frames).

public struct GrayImage: Equatable, Sendable {
    public var w: Int
    public var h: Int
    public var data: [UInt8]

    public init(w: Int, h: Int, fill: UInt8 = 0) {
        self.w = w
        self.h = h
        data = [UInt8](repeating: fill, count: w * h)
    }

    public init(w: Int, h: Int, data: [UInt8]) {
        self.w = w
        self.h = h
        self.data = data
    }
}

/// A crop of the camera's luma plane positioned at (offX, offY) in full-frame pixels.
public struct GrayRegion: Sendable {
    public var data: [UInt8]
    public var w: Int
    public var h: Int
    public var offX: Int
    public var offY: Int

    public init(data: [UInt8], w: Int, h: Int, offX: Int, offY: Int) {
        self.data = data
        self.w = w
        self.h = h
        self.offX = offX
        self.offY = offY
    }
}

/// Perspective-rectifies a card region into an outW×outH grayscale image (bilinear sampling).
public func warpGray(_ src: GrayRegion, _ H: Homography, _ r: CardRect, _ outW: Int, _ outH: Int) -> GrayImage {
    var out = GrayImage(w: outW, h: outH)
    let du = (r.u1 - r.u0) / Double(outW)
    let dv = (r.v1 - r.v0) / Double(outH)
    src.data.withUnsafeBufferPointer { d in
        for j in 0..<outH {
            let v = r.v0 + (Double(j) + 0.5) * dv
            for i in 0..<outW {
                let u = r.u0 + (Double(i) + 0.5) * du
                let p = H.apply(u, v)
                let x = p.x - Double(src.offX) - 0.5
                let y = p.y - Double(src.offY) - 0.5
                let x0 = Int(x.rounded(.down)), y0 = Int(y.rounded(.down))
                if x0 < 0 || y0 < 0 || x0 + 1 >= src.w || y0 + 1 >= src.h { continue }
                let fx = x - Double(x0), fy = y - Double(y0)
                let i00 = y0 * src.w + x0
                let top = Double(d[i00]) * (1 - fx) + Double(d[i00 + 1]) * fx
                let bot = Double(d[i00 + src.w]) * (1 - fx) + Double(d[i00 + src.w + 1]) * fx
                out.data[j * outW + i] = UInt8(clamping: Int((top * (1 - fy) + bot * fy).rounded()))
            }
        }
    }
    return out
}

public func percentile(_ g: GrayImage, _ p: Double) -> Int {
    var hist = [Int](repeating: 0, count: 256)
    for v in g.data { hist[Int(v)] += 1 }
    let target = p * Double(g.data.count)
    var acc = 0
    for v in 0..<256 {
        acc += hist[v]
        if Double(acc) >= target { return v }
    }
    return 255
}

/// Normalises contrast and makes text dark-on-light. Collector info is usually light text on a black
/// border, so most crops get inverted.
public func normalizeForOcr(_ g: GrayImage) -> (img: GrayImage, inverted: Bool) {
    let median = percentile(g, 0.5)
    let inverted = median < 128
    let lo = Double(percentile(g, 0.02))
    let hi = Double(percentile(g, 0.98))
    let span = max(1, hi - lo)
    var out = GrayImage(w: g.w, h: g.h)
    for i in 0..<g.data.count {
        var v = (Double(g.data[i]) - lo) * 255 / span
        if inverted { v = 255 - v }
        out.data[i] = UInt8(clamping: Int(v.rounded()))
    }
    return (out, inverted)
}

/// Local-mean adaptive threshold (Bradley). Robust to uneven light and soft glare.
public func adaptiveBinarize(_ g: GrayImage, window: Int, t: Double = 0.12) -> GrayImage {
    let w = g.w, h = g.h
    var integral = [Double](repeating: 0, count: (w + 1) * (h + 1))
    for y in 0..<h {
        var row = 0.0
        for x in 0..<w {
            row += Double(g.data[y * w + x])
            integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row
        }
    }
    var out = GrayImage(w: w, h: h)
    let r = max(2, window / 2)
    for y in 0..<h {
        let y0 = max(0, y - r), y1 = min(h - 1, y + r)
        for x in 0..<w {
            let x0 = max(0, x - r), x1 = min(w - 1, x + r)
            let count = Double((x1 - x0 + 1) * (y1 - y0 + 1))
            let sum = integral[(y1 + 1) * (w + 1) + x1 + 1] - integral[y0 * (w + 1) + x1 + 1] - integral[(y1 + 1) * (w + 1) + x0] + integral[y0 * (w + 1) + x0]
            out.data[y * w + x] = Double(g.data[y * w + x]) * count < sum * (1 - t) ? 0 : 255
        }
    }
    return out
}

public func pad(_ g: GrayImage, _ n: Int, fill: UInt8 = 255) -> GrayImage {
    var out = GrayImage(w: g.w + 2 * n, h: g.h + 2 * n, fill: fill)
    for y in 0..<g.h {
        let dst = (y + n) * out.w + n
        out.data.replaceSubrange(dst..<(dst + g.w), with: g.data[(y * g.w)..<((y + 1) * g.w)])
    }
    return out
}

public func boxBlur(_ g: GrayImage, _ r: Int) -> GrayImage {
    let w = g.w, h = g.h
    var tmp = [Double](repeating: 0, count: w * h)
    var out = GrayImage(w: w, h: h)
    for y in 0..<h {
        for x in 0..<w {
            var s = 0.0, n = 0.0
            for k in -r...r {
                let xx = x + k
                if xx >= 0 && xx < w {
                    s += Double(g.data[y * w + xx])
                    n += 1
                }
            }
            tmp[y * w + x] = s / n
        }
    }
    for y in 0..<h {
        for x in 0..<w {
            var s = 0.0, n = 0.0
            for k in -r...r {
                let yy = y + k
                if yy >= 0 && yy < h {
                    s += tmp[yy * w + x]
                    n += 1
                }
            }
            out.data[y * w + x] = UInt8(clamping: Int((s / n).rounded()))
        }
    }
    return out
}

public enum Level: String, Codable, Sendable { case good, ok, bad }

public struct QualityLevels: Codable, Equatable, Sendable {
    public var sharpness: Level
    public var contrast: Level
    public var glare: Level
    public var resolution: Level

    public var all: [(String, Level)] { [("sharpness", sharpness), ("contrast", contrast), ("glare", glare), ("resolution", resolution)] }
}

public struct Quality: Codable, Equatable, Sendable {
    /// Edge sharpness: high-percentile |Laplacian| relative to contrast (≈0.1 blurry … 0.6+ crisp).
    public var sharpness: Double
    /// Luminance spread p95 − p5 (0–255).
    public var contrast: Int
    /// Fraction of pixels blown out after a blur (thin white text does not count, glare patches do).
    public var glare: Double
    /// Camera pixels per millimetre on the card.
    public var pxPerMm: Double
    public var levels: QualityLevels
    public var overall: Level
}

/// Thresholds are first guesses; tune them with real drop-stand footage.
public enum QualityThresholds {
    public static let sharpness = (good: 0.35, ok: 0.2)
    public static let contrast = (good: 110.0, ok: 60.0)
    public static let glare = (good: 0.01, ok: 0.04)
    public static let pxPerMm = (good: 9.0, ok: 6.0)
}

/// Quality metrics. `g` must be sampled at roughly native camera resolution for sharpness to mean anything.
public func measureQuality(_ g: GrayImage, pxPerMm: Double) -> Quality {
    let w = g.w, h = g.h
    let contrast = percentile(g, 0.95) - percentile(g, 0.05)
    var laps: [Int] = []
    laps.reserveCapacity(max(0, (w - 2) * (h - 2)))
    if w > 2 && h > 2 {
        for y in 1..<(h - 1) {
            for x in 1..<(w - 1) {
                let i = y * w + x
                let l = 4 * Int(g.data[i]) - Int(g.data[i - 1]) - Int(g.data[i + 1]) - Int(g.data[i - w]) - Int(g.data[i + w])
                laps.append(min(1020, abs(l)))
            }
        }
    }
    laps.sort()
    let lapHi = laps.isEmpty ? 0 : laps[Int(Double(laps.count) * 0.995)]
    let sharpness = contrast > 0 ? Double(lapHi) / Double(contrast) : 0
    let blurred = boxBlur(g, 2)
    let sat = blurred.data.reduce(0) { $0 + ($1 >= 245 ? 1 : 0) }
    let glare = Double(sat) / Double(max(1, blurred.data.count))
    let T = QualityThresholds.self
    func hiGood(_ v: Double, _ t: (good: Double, ok: Double)) -> Level { v >= t.good ? .good : v >= t.ok ? .ok : .bad }
    func loGood(_ v: Double, _ t: (good: Double, ok: Double)) -> Level { v <= t.good ? .good : v <= t.ok ? .ok : .bad }
    let levels = QualityLevels(
        sharpness: hiGood(sharpness, T.sharpness), contrast: hiGood(Double(contrast), T.contrast), glare: loGood(glare, T.glare),
        resolution: hiGood(pxPerMm, T.pxPerMm)
    )
    let vals = levels.all.map(\.1)
    let overall: Level = vals.contains(.bad) ? .bad : vals.contains(.ok) ? .ok : .good
    return Quality(sharpness: sharpness, contrast: contrast, glare: glare, pxPerMm: pxPerMm, levels: levels, overall: overall)
}

public struct BlobShape: Equatable, Sendable {
    /// Dark pixels / bounding-box area: ≈0.75+ for a bullet •, ≈0.35–0.55 for a star ★.
    public var fill: Double
    /// Mean width of the top 30 % of rows / max row width.
    public var topRatio: Double
    public var w: Int
    public var h: Int
    /// Blob size relative to the text height.
    public var relSize: Double
    /// Bounding box top-left in image pixels.
    public var x: Int
    public var y: Int
}

/// Largest dark blob inside a rectangle of a dark-on-light grayscale image, thresholded halfway between
/// local background and ink. Used to tell the collector-line separator apart: • (non-foil) vs ★ (foil).
public func largestBlob(_ g: GrayImage, _ fx0: Double, _ fy0: Double, _ fx1: Double, _ fy1: Double, textH: Double) -> BlobShape? {
    let x0 = max(0, Int(fx0.rounded(.down))), y0 = max(0, Int(fy0.rounded(.down)))
    let x1 = min(g.w, Int(fx1.rounded(.up))), y1 = min(g.h, Int(fy1.rounded(.up)))
    let W = x1 - x0, H = y1 - y0
    if W < 2 || H < 2 { return nil }
    var lo = 255, hi = 0
    for y in y0..<y1 {
        for x in x0..<x1 {
            let v = Int(g.data[y * g.w + x])
            lo = min(lo, v)
            hi = max(hi, v)
        }
    }
    if hi - lo < 40 { return nil }
    let thr = Double(lo + hi) / 2
    func dark(_ x: Int, _ y: Int) -> Bool { Double(g.data[y * g.w + x]) < thr }
    var label = [Int](repeating: -1, count: W * H)
    var best = -1, bestCount = 0
    var bestBox = (0, 0, 0, 0)
    var stack: [(Int, Int)] = []
    var id = 0
    for y in y0..<y1 {
        for x in x0..<x1 {
            let li = (y - y0) * W + (x - x0)
            if label[li] >= 0 || !dark(x, y) { continue }
            var count = 0
            var bx0 = x, bx1 = x, by0 = y, by1 = y
            stack.append((x, y))
            label[li] = id
            while let p = stack.popLast() {
                let (cx, cy) = p
                count += 1
                bx0 = min(bx0, cx)
                bx1 = max(bx1, cx)
                by0 = min(by0, cy)
                by1 = max(by1, cy)
                for (nx, ny) in [(cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)] {
                    if nx < x0 || ny < y0 || nx >= x1 || ny >= y1 { continue }
                    let ni = (ny - y0) * W + (nx - x0)
                    if label[ni] >= 0 || !dark(nx, ny) { continue }
                    label[ni] = id
                    stack.append((nx, ny))
                }
            }
            // Blobs cut by the left/right edge are slivers of the neighbouring letters, not the separator.
            let touchesEdge = bx0 == x0 || bx1 == x1 - 1
            if !touchesEdge && count > bestCount {
                bestCount = count
                best = id
                bestBox = (bx0, by0, bx1, by1)
            }
            id += 1
        }
    }
    if best < 0 { return nil }
    let (bx0, by0, bx1, by1) = bestBox
    let w = bx1 - bx0 + 1, h = by1 - by0 + 1
    var rows: [Int] = []
    for y in by0...by1 {
        var n = 0
        for x in bx0...bx1 where label[(y - y0) * W + (x - x0)] == best { n += 1 }
        rows.append(n)
    }
    let maxRow = rows.max() ?? 1
    let top = rows.prefix(max(1, Int((Double(h) * 0.3).rounded())))
    let topRatio = Double(top.reduce(0, +)) / Double(top.count) / Double(max(1, maxRow))
    return BlobShape(fill: Double(bestCount) / Double(w * h), topRatio: topRatio, w: w, h: h,
                     relSize: Double(max(w, h)) / max(1, textH), x: bx0, y: by0)
}

/// Mean absolute difference of two equally sized byte buffers (every 7th byte).
public func frameDiff(_ a: [UInt8], _ b: [UInt8]) -> Double {
    var sum = 0, n = 0
    var i = 0
    while i < min(a.count, b.count) {
        sum += abs(Int(a[i]) - Int(b[i]))
        n += 1
        i += 7
    }
    return n > 0 ? Double(sum) / Double(n) : 0
}

/// Averages equally sized luma crops (sensor noise drops by ~√n, which matters for the tiny ★ / •).
public func averageRegions(_ regions: [GrayRegion]) -> GrayRegion? {
    guard var first = regions.first else { return nil }
    if regions.count == 1 { return first }
    var sum = [Int](repeating: 0, count: first.data.count)
    for r in regions {
        for i in 0..<min(sum.count, r.data.count) { sum[i] += Int(r.data[i]) }
    }
    let n = Double(regions.count)
    first.data = sum.map { UInt8(clamping: Int((Double($0) / n).rounded())) }
    return first
}
