import Foundation

// Perspective geometry: maps normalised card coordinates (u, v) ∈ [0,1]² to camera pixels.
// u runs left → right, v runs top (title) → bottom (collector info). Port of src/geometry.ts.

public struct Point: Codable, Equatable, Sendable {
    public var x: Double
    public var y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

/// Corners in camera pixel coordinates, in card order: TL, TR, BR, BL.
public typealias Quad = [Point]

/// Region of the card in normalised card coordinates.
public struct CardRect: Codable, Equatable, Sendable {
    public var u0: Double
    public var v0: Double
    public var u1: Double
    public var v1: Double

    public init(u0: Double, v0: Double, u1: Double, v1: Double) {
        self.u0 = u0
        self.v0 = v0
        self.u1 = u1
        self.v1 = v1
    }
}

/// Physical MTG card size in millimetres.
public let CARD_W_MM = 63.0
public let CARD_H_MM = 88.0

/// 3×3 homography, row-major.
public struct Homography: Sendable {
    public var m: [Double]

    public func apply(_ u: Double, _ v: Double) -> Point {
        let w = m[6] * u + m[7] * v + m[8]
        return Point(x: (m[0] * u + m[1] * v + m[2]) / w, y: (m[3] * u + m[4] * v + m[5]) / w)
    }

    public func corners(_ r: CardRect) -> Quad {
        [apply(r.u0, r.v0), apply(r.u1, r.v0), apply(r.u1, r.v1), apply(r.u0, r.v1)]
    }
}

/// Solves A·x = b (n×n) with partial pivoting. nil when singular.
func solveLinear(_ A: [[Double]], _ b: [Double]) -> [Double]? {
    let n = b.count
    var M = A.enumerated().map { $0.element + [b[$0.offset]] }
    for c in 0..<n {
        var piv = c
        for r in (c + 1)..<n where abs(M[r][c]) > abs(M[piv][c]) { piv = r }
        if abs(M[piv][c]) < 1e-12 { return nil }
        M.swapAt(c, piv)
        for r in 0..<n where r != c {
            let f = M[r][c] / M[c][c]
            if f == 0 { continue }
            for k in c...n { M[r][k] -= f * M[c][k] }
        }
    }
    return (0..<n).map { M[$0][n] / M[$0][$0] }
}

/// Homography mapping src[i] → dst[i] for four point pairs.
public func homographyFrom(_ src: [Point], _ dst: [Point]) -> Homography? {
    var A: [[Double]] = []
    var b: [Double] = []
    for i in 0..<4 {
        let (x, y) = (src[i].x, src[i].y)
        let (X, Y) = (dst[i].x, dst[i].y)
        A.append([x, y, 1, 0, 0, 0, -x * X, -y * X])
        b.append(X)
        A.append([0, 0, 0, x, y, 1, -x * Y, -y * Y])
        b.append(Y)
    }
    guard let h = solveLinear(A, b) else { return nil }
    return Homography(m: h + [1])
}

/// Homography from the unit card square to a camera quad.
public func cardToImage(_ quad: Quad) -> Homography? {
    guard quad.count == 4 else { return nil }
    return homographyFrom([Point(x: 0, y: 0), Point(x: 1, y: 0), Point(x: 1, y: 1), Point(x: 0, y: 1)], quad)
}

public struct PixelBox: Equatable, Sendable {
    public var x: Int
    public var y: Int
    public var w: Int
    public var h: Int

    public init(x: Int, y: Int, w: Int, h: Int) {
        self.x = x
        self.y = y
        self.w = w
        self.h = h
    }
}

public func boundingBox(_ pts: [Point], pad: Double = 0, maxW: Int = .max, maxH: Int = .max) -> PixelBox {
    let xs = pts.map(\.x), ys = pts.map(\.y)
    let x0 = max(0, Int((xs.min()! - pad).rounded(.down)))
    let y0 = max(0, Int((ys.min()! - pad).rounded(.down)))
    let x1 = min(maxW, Int((xs.max()! + pad).rounded(.up)))
    let y1 = min(maxH, Int((ys.max()! + pad).rounded(.up)))
    return PixelBox(x: x0, y: y0, w: max(1, x1 - x0), h: max(1, y1 - y0))
}

private func dist(_ a: Point, _ b: Point) -> Double { hypot(a.x - b.x, a.y - b.y) }

/// Approximate camera pixels per millimetre inside a card rect (geometric mean of both axes).
public func pixelsPerMm(_ H: Homography, _ r: CardRect) -> Double {
    let q = H.corners(r)
    let wPx = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2
    let hPx = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2
    let wMm = (r.u1 - r.u0) * CARD_W_MM
    let hMm = (r.v1 - r.v0) * CARD_H_MM
    return ((wPx / wMm) * (hPx / hMm)).squareRoot()
}

/// Is the quad convex and non-degenerate (all cross products share sign)?
public func isConvexQuad(_ q: [Point]) -> Bool {
    guard q.count == 4 else { return false }
    var sign = 0.0
    for i in 0..<4 {
        let a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4]
        let cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
        if abs(cross) < 1e-6 { return false }
        let s: Double = cross > 0 ? 1 : -1
        if sign == 0 { sign = s } else if s != sign { return false }
    }
    return true
}

/// Reorders four corners so the quad runs TL, TR, BR, BL around its centre (clockwise on screen) and the
/// first edge (TL → TR) is a short side, i.e. the card is upright. Two answers fit (title up or down):
/// this returns one; `flipQuad` gives the other.
public func orderCardQuad(_ pts: [Point]) -> Quad {
    let cx = pts.map(\.x).reduce(0, +) / 4, cy = pts.map(\.y).reduce(0, +) / 4
    // Sort by angle around the centre: clockwise in image coordinates (y down).
    var q = pts.sorted { atan2($0.y - cy, $0.x - cx) < atan2($1.y - cy, $1.x - cx) }
    // Make the first edge a short one.
    if dist(q[0], q[1]) > dist(q[1], q[2]) { q = [q[1], q[2], q[3], q[0]] }
    return q
}

/// The same card turned 180° (title at the other end).
public func flipQuad(_ q: Quad) -> Quad { [q[2], q[3], q[0], q[1]] }

/// Where points move when the camera zoom changes from `from` to `to`: zoom scales the picture about its
/// centre. Works on normalised (0–1) points.
public func rezoomPoints(_ pts: [Point], from: Double, to: Double, cx: Double = 0.5, cy: Double = 0.5) -> [Point] {
    let k = to / from
    if !k.isFinite || k <= 0 || k == 1 { return pts }
    return pts.map { Point(x: cx + ($0.x - cx) * k, y: cy + ($0.y - cy) * k) }
}

/// Everything derived from a calibration for one frame size.
public struct CardGeometry: Sendable {
    public let cal: Calibration
    public let frameW: Int
    public let frameH: Int
    public let quad: Quad
    public let H: Homography

    public init?(_ cal: Calibration, frameW: Int, frameH: Int) {
        self.cal = cal
        self.frameW = frameW
        self.frameH = frameH
        quad = cal.cornersPx(frameW, frameH)
        guard isConvexQuad(quad), let H = cardToImage(quad) else { return nil }
        self.H = H
    }

    /// Motion-detection zone: the card's bounding box.
    public var zone: PixelBox { boundingBox(quad, maxW: frameW, maxH: frameH) }

    public func roiQuad(_ r: CardRect) -> Quad { H.corners(r) }

    public func roiBox(_ r: CardRect) -> PixelBox { boundingBox(roiQuad(r), pad: 3, maxW: frameW, maxH: frameH) }

    public func pxPerMm(_ r: CardRect) -> Double { pixelsPerMm(H, r) }

    public func size(_ r: CardRect, pxPerMm: Double) -> (w: Int, h: Int) {
        (max(8, Int(((r.u1 - r.u0) * CARD_W_MM * pxPerMm).rounded())), max(8, Int(((r.v1 - r.v0) * CARD_H_MM * pxPerMm).rounded())))
    }

    /// Rectified crop at `pxPerMm` output density.
    public func warp(_ region: GrayRegion, _ r: CardRect, pxPerMm: Double) -> GrayImage {
        let s = size(r, pxPerMm: pxPerMm)
        return warpGray(region, H, r, s.w, s.h)
    }

    /// Rectified crop at the camera's native density (for honest sharpness numbers).
    public func warpNative(_ region: GrayRegion, _ r: CardRect) -> GrayImage {
        warp(region, r, pxPerMm: max(2, pxPerMm(r)))
    }

    public func quality(_ region: GrayRegion, _ r: CardRect) -> Quality {
        measureQuality(warpNative(region, r), pxPerMm: pxPerMm(r))
    }
}

// MARK: Picking the tapped card (Free scan)

/// Area of a quad (shoelace), in its own units.
public func quadArea(_ q: Quad) -> Double {
    abs((0..<q.count).reduce(0.0) { $0 + q[$1].x * q[($1 + 1) % q.count].y - q[($1 + 1) % q.count].x * q[$1].y }) / 2
}

/// Is the point inside a convex quad (same side of every edge)?
public func quadContains(_ q: Quad, _ p: Point) -> Bool {
    var sign = 0.0
    for i in 0..<q.count {
        let a = q[i], b = q[(i + 1) % q.count]
        let c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
        if c == 0 { continue }
        if sign == 0 { sign = c } else if (c > 0) != (sign > 0) { return false }
    }
    return true
}

/// Distance from a point to a quad: 0 inside, else to the nearest edge.
public func distanceToQuad(_ q: Quad, _ p: Point) -> Double {
    if quadContains(q, p) { return 0 }
    return (0..<q.count).map { i -> Double in
        let a = q[i], b = q[(i + 1) % q.count]
        let dx = b.x - a.x, dy = b.y - a.y
        let len2 = dx * dx + dy * dy
        let t = len2 == 0 ? 0 : max(0, min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
        return hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
    }.min() ?? .infinity
}

/// Which detected card a tap means. The smallest card containing the tap (a box around several cards loses
/// to the card itself); else the nearest card whose edge is within a fifth of its own short side (a tap just off
/// the border); else none. Never a card elsewhere, so tapping one card of a row does not scan its neighbour.
/// Without a tap, the biggest card.
public func pickCard(_ quads: [Quad], near tap: Point?) -> Quad? {
    guard let p = tap else { return quads.max { quadArea($0) < quadArea($1) } }
    if let hit = quads.filter({ quadContains($0, p) }).min(by: { quadArea($0) < quadArea($1) }) { return hit }
    let close = quads.compactMap { q -> (Quad, Double)? in
        let short = min(dist(q[0], q[1]), dist(q[1], q[2]))
        let d = distanceToQuad(q, p)
        return d <= short * 0.2 ? (q, d) : nil
    }
    return close.min { $0.1 < $1.1 }?.0
}
