import CardfallCore
import CardfallVision
import SwiftUI
import Vision

/// Calibration state: the four card corners (normalised, unrotated frame space), the read regions, zoom, and
/// a live preview of what OCR will read (crop, Vision text, quality).
@MainActor
final class CalibrationModel: ObservableObject {
    static let labels = ["Top-left", "Top-right", "Bottom-right", "Bottom-left"]

    @Published var corners: [Point]
    @Published var collectorRoi: CardRect
    @Published var titleRoi: CardRect
    @Published var dragging: Int?
    @Published private(set) var collectorImage: UIImage?
    @Published private(set) var titleImage: UIImage?
    @Published private(set) var readText = ""
    @Published private(set) var readParsed = ""
    @Published private(set) var quality: Quality?
    @Published private(set) var loupe: UIImage?
    @Published private(set) var detecting = false
    @Published var showDetails = false

    private weak var app: AppModel?
    private var loopTask: Task<Void, Never>?
    private var ocrBusy = false
    private var focusedFor: [Point] = []
    private var sets: Set<String> = []

    init(app: AppModel) {
        self.app = app
        let cal = app.calibration
        corners = cal.map { c in c.aspectMismatch(app.frameSize.w, app.frameSize.h) ? [] : c.corners } ?? []
        collectorRoi = cal?.collectorRoi ?? DEFAULT_COLLECTOR_ROI
        titleRoi = cal?.titleRoi ?? DEFAULT_TITLE_ROI
    }

    var valid: Bool { corners.count == 4 && isConvexQuad(corners) }

    /// Text next to the corner guide: while placing, only the step (the guide shows which corner); then what to do.
    var hint: String {
        let n = corners.count
        if n == 0 { return "1/4 · or press Auto" }
        if n < 4 { return "\(n + 1)/4" }
        return valid ? "Drag points to fine-tune." : "Corners must form a convex card shape in order TL → TR → BR → BL. Reset and try again."
    }

    /// The same in words, for VoiceOver.
    var spokenHint: String {
        let n = corners.count
        if n < 4 { return "Tap the card's \(Self.labels[n].lowercased()) corner, \(n + 1) of 4. Top is the title side. Or press Auto." }
        return hint
    }

    func geometry(_ w: Int, _ h: Int) -> CardGeometry? {
        guard valid, w > 0 else { return nil }
        return CardGeometry(Calibration(corners: corners, videoW: w, videoH: h, collectorRoi: collectorRoi, titleRoi: titleRoi), frameW: w, frameH: h)
    }

    func start() {
        loopTask?.cancel()
        loopTask = Task { [weak self] in
            if let app = self?.app { self?.sets = await app.scryfall.knownSetCodes() }
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(nanoseconds: self?.dragging != nil ? 80_000_000 : 500_000_000)
            }
        }
    }

    func stop() { loopTask?.cancel() }

    /// One preview update: the loupe while dragging, otherwise the OCR crops + quality (+ Vision text).
    private func tick() {
        guard let app else { return }
        let corners = corners, drag = dragging
        let collectorRoi = collectorRoi, titleRoi = titleRoi
        let wantOcr = !ocrBusy && drag == nil
        if valid && drag == nil && focusedFor != corners {
            // Focus + exposure on the collector line while calibrating (continuous AF keeps following it).
            focusedFor = corners
            if let g = geometry(app.frameSize.w, app.frameSize.h) {
                let q = g.roiQuad(collectorRoi)
                let c = CGPoint(x: q.map(\.x).reduce(0, +) / 4 / Double(g.frameW), y: q.map(\.y).reduce(0, +) / 4 / Double(g.frameH))
                Task { _ = await app.camera.meter(at: c, lockAfter: false) }
            }
        }
        if wantOcr && valid { ocrBusy = true }
        let knownSets = sets
        app.frames.requestFrame { [weak self] pb in
            CVPixelBufferLockBaseAddress(pb, .readOnly)
            defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
            guard let luma = Luma(pb) else { return }
            let W = luma.width, H = luma.height
            if let i = drag, i < corners.count {
                // Loupe: 80 × 80 frame px around the corner, turned upright like the preview.
                let c = corners[i]
                let r = luma.region(PixelBox(x: Int(c.x * Double(W)) - 40, y: Int(c.y * Double(H)) - 40, w: 80, h: 80))
                let img = GrayImage(w: r.w, h: r.h, data: r.data).cgImage.map { UIImage(cgImage: $0, scale: 1, orientation: .right) }
                Task { @MainActor in self?.loupe = img }
                return
            }
            guard corners.count == 4, isConvexQuad(corners),
                  let g = CardGeometry(Calibration(corners: corners, videoW: W, videoH: H, collectorRoi: collectorRoi, titleRoi: titleRoi), frameW: W, frameH: H)
            else {
                Task { @MainActor in self?.ocrBusy = false }
                return
            }
            let cr = luma.region(g.roiBox(collectorRoi)), tr = luma.region(g.roiBox(titleRoi))
            let q = g.quality(cr, collectorRoi)
            let crop = pad(normalizeForOcr(g.warp(cr, collectorRoi, pxPerMm: Config.ocrPxPerMm)).img, 16)
            let title = pad(normalizeForOcr(g.warp(tr, titleRoi, pxPerMm: Config.ocrPxPerMm)).img, 16)
            let ci = crop.cgImage.map(UIImage.init(cgImage:)), ti = title.cgImage.map(UIImage.init(cgImage:))
            Task { @MainActor in
                self?.collectorImage = ci
                self?.titleImage = ti
                self?.quality = q
            }
            guard wantOcr else { return }
            Task.detached(priority: .utility) {
                let r = try? VisionOCR.read(crop, languageCorrection: false)
                let p = r.map { parseCollectorText($0.text, knownSets: knownSets) }
                let parsed = p.map { p in
                    [p.setCode.map { "set \($0.uppercased())" }, p.collectorNumber.map { "#\($0)" }, p.lang.map { "lang \($0)" },
                     p.foil == nil ? nil : (p.foil == true ? "★ foil" : "• non-foil")].compactMap { $0 }.joined(separator: " · ")
                } ?? ""
                await MainActor.run {
                    self?.readText = r?.text.replacingOccurrences(of: "\n", with: " ⏎ ") ?? ""
                    self?.readParsed = parsed
                    self?.ocrBusy = false
                }
            }
        }
    }

    // MARK: Editing

    func reset() {
        corners = []
        readText = ""
        readParsed = ""
        quality = nil
        collectorImage = nil
        titleImage = nil
    }

    func autoDetect() async {
        guard let app, !detecting else { return }
        detecting = true
        defer { detecting = false }
        if let q = await app.autoDetect() {
            corners = q
            app.showToast("Card found — check the points, then Save.")
        } else {
            app.showToast("No card found. Place a card in the stand, or tap the corners.")
        }
    }
}

struct CalibrationView: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var bridge: PreviewBridge
    @StateObject private var model: CalibrationModel
    @State private var dragStart: (idx: Int, orig: Point, at: CGPoint)?

    init(app: AppModel, bridge: PreviewBridge) {
        self.bridge = bridge
        _model = StateObject(wrappedValue: CalibrationModel(app: app))
    }

    var body: some View {
        ZStack {
            Canvas { [pts = cornerPoints, rois = roiPoints, dragging = model.dragging] ctx, _ in
                if pts.count > 1 {
                    var p = Path()
                    p.addLines(pts)
                    if pts.count == 4 { p.closeSubpath() }
                    ctx.stroke(p, with: .color(Theme.ok), lineWidth: 2)
                }
                for (quad, color) in rois {
                    var p = Path()
                    p.addLines(quad)
                    p.closeSubpath()
                    ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                }
                for (i, p) in pts.enumerated() {
                    let r: CGFloat = dragging == i ? 14 : 10
                    let circle = Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r))
                    ctx.fill(circle, with: .color(Theme.ok.opacity(0.25)))
                    ctx.stroke(circle, with: .color(Theme.ok), lineWidth: 2)
                    ctx.fill(Path(ellipseIn: CGRect(x: p.x - 2, y: p.y - 2, width: 4, height: 4)), with: .color(.white))
                    ctx.draw(Text("\(i + 1)").font(.caption.bold()).foregroundColor(Theme.ok), at: CGPoint(x: p.x + 16, y: p.y - 16))
                }
            }
            .ignoresSafeArea()
            .contentShape(Rectangle())
            .gesture(dragGesture)

            if model.dragging != nil, let img = model.loupe {
                loupe(img)
            }

            VStack(spacing: 8) {
                HStack(alignment: .top, spacing: 8) {
                    HStack(spacing: 12) {
                        CornerGuide(placed: model.corners.count, valid: model.corners.count < 4 || model.valid)
                        Text(model.hint).font(.subheadline).foregroundStyle(model.corners.count < 4 ? Theme.muted : Theme.text)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(model.spokenHint)
                    Button(model.detecting ? "Finding…" : "Auto") { Task { await model.autoDetect() } }
                        .buttonStyle(PillButtonStyle(primary: true))
                        .disabled(model.detecting)
                    if app.settings.advanced {
                        Button(model.showDetails ? "Hide" : "Details") { model.showDetails.toggle() }.buttonStyle(PillButtonStyle())
                    }
                }
                .padding(12)
                .background(Theme.panel.opacity(0.92), in: RoundedRectangle(cornerRadius: 14))
                Spacer()
                bottomPanel
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
        .onAppear { model.start() }
        .onDisappear { model.stop() }
    }

    /// Corner handles in view points (computed on the main actor, drawn by the Canvas).
    private var cornerPoints: [CGPoint] {
        _ = bridge.revision
        return model.corners.map { bridge.toView($0) }
    }

    private var roiPoints: [([CGPoint], Color)] {
        guard let g = model.geometry(app.frameSize.w, app.frameSize.h) else { return [] }
        let W = Double(g.frameW), H = Double(g.frameH)
        return [(model.collectorRoi, Theme.accent), (model.titleRoi, Theme.title)].map { roi, color in
            (g.roiQuad(roi).map { bridge.toView(Point(x: $0.x / W, y: $0.y / H)) }, color)
        }
    }

    private var dragGesture: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { v in
                if dragStart == nil {
                    // Nearest corner within reach, or a new corner where the finger went down.
                    let pts = model.corners.map { bridge.toView($0) }
                    let near = pts.enumerated().map { ($0.offset, hypot($0.element.x - v.startLocation.x, $0.element.y - v.startLocation.y)) }
                        .filter { $0.1 < 36 }.min { $0.1 < $1.1 }?.0
                    if let i = near {
                        dragStart = (i, model.corners[i], v.startLocation)
                    } else if model.corners.count < 4 {
                        let p = clamp(bridge.toFrame(v.startLocation))
                        model.corners.append(p)
                        dragStart = (model.corners.count - 1, p, v.startLocation)
                    } else {
                        return
                    }
                    model.dragging = dragStart?.idx
                }
                guard let d = dragStart else { return }
                // Relative drag at half speed: precise placement without the finger hiding the point.
                let o = bridge.toView(d.orig)
                let target = CGPoint(x: o.x + (v.location.x - d.at.x) * 0.5, y: o.y + (v.location.y - d.at.y) * 0.5)
                model.corners[d.idx] = clamp(bridge.toFrame(target))
            }
            .onEnded { _ in
                dragStart = nil
                model.dragging = nil
            }
    }

    private func clamp(_ p: Point) -> Point { Point(x: min(1, max(0, p.x)), y: min(1, max(0, p.y))) }

    private func loupe(_ img: UIImage) -> some View {
        let p = model.dragging.flatMap { $0 < model.corners.count ? bridge.toView(model.corners[$0]) : nil } ?? .zero
        let onRight = p.x < UIScreen.main.bounds.width / 2
        return VStack {
            HStack {
                if onRight { Spacer() }
                Image(uiImage: img)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 150, height: 150)
                    .overlay {
                        Path { path in
                            path.move(to: CGPoint(x: 75, y: 0)); path.addLine(to: CGPoint(x: 75, y: 150))
                            path.move(to: CGPoint(x: 0, y: 75)); path.addLine(to: CGPoint(x: 150, y: 75))
                        }.stroke(Theme.ok, lineWidth: 1)
                    }
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Theme.ok, lineWidth: 2))
                if !onRight { Spacer() }
            }
            .padding(.top, 90)
            .padding(.horizontal, 16)
            Spacer()
        }
        .allowsHitTesting(false)
    }

    private var bottomPanel: some View {
        VStack(alignment: .leading, spacing: 8) {
            if model.showDetails && app.settings.advanced {
                details
            }
            if let ci = model.collectorImage {
                Image(uiImage: ci).resizable().interpolation(.medium).aspectRatio(contentMode: .fit)
                    .frame(maxHeight: 44).frame(maxWidth: .infinity)
                    .background(Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                if !model.readText.isEmpty || !model.readParsed.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.readText.isEmpty ? "—" : model.readText).font(.caption.monospaced()).lineLimit(2)
                        if !model.readParsed.isEmpty { Text(model.readParsed).font(.caption.bold()).foregroundStyle(Theme.good) }
                    }
                }
            }
            HStack(spacing: 8) {
                if let q = model.quality {
                    Text("Quality: \(q.overall.word)").font(.caption.bold()).foregroundStyle(q.overall.color)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(q.overall.color.opacity(0.15), in: Capsule())
                }
                Spacer()
                ZoomControl(camera: app.camera) { from, to in
                    model.corners = rezoomPoints(model.corners, from: Double(from), to: Double(to))
                }
            }
            HStack(spacing: 8) {
                Button("Cancel") {
                    app.cancelCalibration()
                }
                .buttonStyle(PillButtonStyle())
                .disabled(app.calibration == nil)
                Button("Reset") { model.reset() }.buttonStyle(PillButtonStyle())
                Spacer()
                Button("Save") {
                    app.saveCalibration(corners: model.corners, collectorRoi: model.collectorRoi, titleRoi: model.titleRoi)
                }
                .buttonStyle(PillButtonStyle(primary: true))
                .disabled(!model.valid)
                .opacity(model.valid ? 1 : 0.5)
            }
        }
        .padding(12)
        .background(Theme.panel.opacity(0.94), in: RoundedRectangle(cornerRadius: 16))
    }

    private var details: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if let q = model.quality { QualityDetail(quality: q) } else {
                    Text("Quality appears once all four corners are placed.").font(.caption).foregroundStyle(Theme.muted)
                }
                Text("Collector info (set code / number) — what OCR will read:").font(.caption).foregroundStyle(Theme.accent)
                RoiSliders(roi: $model.collectorRoi, def: DEFAULT_COLLECTOR_ROI)
                Text("Title line (fallback):").font(.caption).foregroundStyle(Theme.title)
                if let ti = model.titleImage {
                    Image(uiImage: ti).resizable().aspectRatio(contentMode: .fit).frame(maxHeight: 40).background(Color.white)
                }
                RoiSliders(roi: $model.titleRoi, def: DEFAULT_TITLE_ROI)
                Text("Regions are in card coordinates (0 = left/top edge, 1 = right/bottom edge). Defaults fit the modern (2015+) frame.")
                    .font(.caption2).foregroundStyle(Theme.muted)
                Text("Frame \(app.frameSize.w)×\(app.frameSize.h) · \(app.camera.label)").font(.caption2).foregroundStyle(Theme.muted)
            }
        }
        .frame(maxHeight: 300)
    }
}

private struct RoiSliders: View {
    @Binding var roi: CardRect
    let def: CardRect

    var body: some View {
        VStack(spacing: 2) {
            row("left", \.u0)
            row("right", \.u1)
            row("top", \.v0)
            row("bottom", \.v1)
            Button("Default") { roi = def }.font(.caption).frame(maxWidth: .infinity, alignment: .trailing)
        }
    }

    private func row(_ name: String, _ k: WritableKeyPath<CardRect, Double>) -> some View {
        HStack {
            Text(name).font(.caption).frame(width: 48, alignment: .leading)
            Slider(value: Binding(get: { roi[keyPath: k] }, set: { roi[keyPath: k] = $0 }), in: 0...1, step: 0.002)
            Text(String(format: "%.3f", roi[keyPath: k])).font(.caption.monospacedDigit()).frame(width: 44)
        }
    }
}

/// Zoom − value + ; 1.0× is the main (wide) lens, below that the ultra-wide (macro) range.
private struct ZoomControl: View {
    @ObservedObject var camera: CameraController
    let changed: (CGFloat, CGFloat) -> Void
    /// The zoom asked for last (the camera publishes its own value a moment later).
    @State private var asked: CGFloat?

    private var current: CGFloat { asked ?? camera.zoom }

    var body: some View {
        HStack(spacing: 6) {
            Text("Zoom").font(.caption).foregroundStyle(Theme.muted)
            step(-0.1, "minus")
            Text(String(format: "%.1f×", Double(current / max(0.01, camera.wideZoom)))).font(.caption.monospacedDigit()).frame(width: 40)
            step(0.1, "plus")
        }
    }

    private func step(_ d: CGFloat, _ icon: String) -> some View {
        Button {
            let from = current
            let to = max(camera.minZoom, min(camera.maxZoom, from + d * camera.wideZoom))
            guard abs(to - from) > 0.001 else { return }
            changed(from, to)
            asked = to
            camera.setZoom(to)
        } label: {
            Image(systemName: icon).frame(width: 30, height: 30).background(Theme.panel2, in: Circle())
        }
        .buttonRepeatBehavior(.enabled)
        .disabled(camera.minZoom == camera.maxZoom)
    }
}

/// Which corner to tap next, drawn on a tiny Magic card (title bar = top, art, text box, collector line): placed
/// corners and the path between them in green, the next corner pulsing yellow with a dashed line to it, the rest grey.
/// Order TL → TR → BR → BL; with all four the outline closes.
struct CornerGuide: View {
    let placed: Int
    var valid = true
    @State private var pulse = false

    private static let w: CGFloat = 34
    private static let h: CGFloat = w * 88 / 63
    private static let pad: CGFloat = 7
    private static let unit: [CGPoint] = [CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 0), CGPoint(x: 1, y: 1), CGPoint(x: 0, y: 1)]

    private func corner(_ i: Int) -> CGPoint {
        CGPoint(x: Self.pad + Self.unit[i % 4].x * Self.w, y: Self.pad + Self.unit[i % 4].y * Self.h)
    }

    var body: some View {
        let w = Self.w, h = Self.h, p = Self.pad
        let n = min(max(placed, 0), 4)
        let done = valid ? Theme.good : Theme.bad
        Canvas { ctx, _ in
            // The card.
            ctx.fill(Path(roundedRect: CGRect(x: p, y: p, width: w, height: h), cornerRadius: 3), with: .color(Theme.panel2))
            ctx.stroke(Path(roundedRect: CGRect(x: p, y: p, width: w, height: h), cornerRadius: 3), with: .color(Theme.line), lineWidth: 1)
            ctx.fill(Path(roundedRect: CGRect(x: p + 3, y: p + 3, width: w - 6, height: h * 0.1), cornerRadius: 1.5), with: .color(Theme.title))
            ctx.fill(Path(roundedRect: CGRect(x: p + 3, y: p + 3 + h * 0.13, width: w - 6, height: h * 0.42), cornerRadius: 1), with: .color(Theme.line))
            ctx.fill(Path(roundedRect: CGRect(x: p + 3, y: p + 3 + h * 0.58, width: w - 6, height: h * 0.27), cornerRadius: 1),
                     with: .color(Theme.line.opacity(0.7)))
            ctx.fill(Path(roundedRect: CGRect(x: p + 3, y: p + h * 0.9, width: w * 0.45, height: h * 0.045), cornerRadius: 1),
                     with: .color(Theme.accent.opacity(0.85)))
            // The order: done segments green, the one to the next corner dashed yellow, the rest faint.
            for i in 0..<(n == 4 ? 4 : 3) {
                var seg = Path()
                seg.move(to: corner(i))
                seg.addLine(to: corner(i + 1))
                if i + 1 < n || n == 4 {
                    ctx.stroke(seg, with: .color(done), lineWidth: 2)
                } else if i + 1 == n {
                    ctx.stroke(seg, with: .color(Theme.ok), style: StrokeStyle(lineWidth: 1.5, dash: [3, 2.5]))
                } else {
                    ctx.stroke(seg, with: .color(Theme.muted.opacity(0.35)), lineWidth: 1)
                }
            }
            // Corners.
            for i in 0..<4 {
                let c = corner(i)
                let r: CGFloat = i == n ? 4.5 : 3.2
                let dot = Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
                if i < n {
                    ctx.fill(dot, with: .color(done))
                } else if i == n {
                    ctx.fill(dot, with: .color(Theme.ok))
                } else {
                    ctx.fill(dot, with: .color(Theme.bg))
                    ctx.stroke(dot, with: .color(Theme.muted), lineWidth: 1.3)
                }
            }
        }
        .frame(width: w + 2 * p, height: h + 2 * p)
        .overlay(alignment: .topLeading) {
            // Pulsing ring around the next corner.
            if n < 4 {
                let c = corner(n)
                Circle()
                    .stroke(Theme.ok, lineWidth: 1.5)
                    .frame(width: 15, height: 15)
                    .scaleEffect(pulse ? 1.25 : 0.85)
                    .opacity(pulse ? 0.25 : 0.9)
                    .position(c)
                    .frame(width: w + 2 * p, height: h + 2 * p, alignment: .topLeading)
            }
        }
        .onAppear {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { pulse = true }
        }
    }
}

