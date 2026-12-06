import CardfallCore
import SwiftUI

/// The main screen: camera picture with the scanning zone, status, counter and the overlays (review,
/// calibration, toast, card flight).
struct ScannerView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @StateObject private var bridge = PreviewBridge()
    @State private var flashOn = false

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            preview
                .ignoresSafeArea()
                .overlay { ZoneOverlay(bridge: bridge).ignoresSafeArea().allowsHitTesting(false) }
                .contentShape(Rectangle())
                .onTapGesture(coordinateSpace: .global) { loc in app.tapped(at: bridge.toFrame(loc)) }  // window = layer points
            Color.white.opacity(flashOn ? 0.55 : 0).ignoresSafeArea().allowsHitTesting(false)
            if app.userPaused { pauseBadge }

            VStack(spacing: 0) {
                TopBar()
                Spacer()
                BottomBar()
            }
            .opacity(app.calibrating ? 0 : 1)

            if let err = app.cameraError { cameraErrorView(err) }

            if app.torchPanel && !app.calibrating && app.review == nil {
                TorchPanel(camera: app.camera).transition(.opacity.combined(with: .scale(scale: 0.95, anchor: .topTrailing)))
            }
            if app.calibrating {
                CalibrationView(app: app, bridge: bridge).transition(.opacity)
            }
            if let r = app.review {
                ReviewView(review: r).id(r.id).transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if let t = app.toast {
                VStack {
                    Spacer()
                    Text(t.text)
                        .font(.subheadline.weight(.medium))
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(.ultraThinMaterial, in: Capsule())
                        .background(Theme.panel2.opacity(0.7), in: Capsule())
                        .overlay(Capsule().stroke(Color.white.opacity(0.1)))
                        .shadow(color: .black.opacity(0.35), radius: 10, y: 4)
                        .padding(.horizontal, 20)
                        .padding(.bottom, 110)
                }
                .transition(.opacity)
                .allowsHitTesting(false)
                .id(t.id)
            }
            if let f = app.flight {
                FlightView(flight: f, target: app.counterFrame) { app.flightLanded() }.id(f.id)
            }
        }
        .coordinateSpace(.named("root"))
        .animation(.easeOut(duration: 0.2), value: app.review?.id)
        .animation(.easeOut(duration: 0.2), value: app.calibrating)
        .animation(.easeOut(duration: 0.2), value: app.toast)
        .animation(.easeOut(duration: 0.18), value: app.torchPanel)
        .onChange(of: app.shutterCount) {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            flashOn = true
            withAnimation(.easeOut(duration: 0.35)) { flashOn = false }
        }
        .sheet(item: $app.sheet) { s in
            Group {
                switch s {
                case .inventory: InventoryView()
                case .settings: SettingsView()
                case .log: ScanLogView()
                }
            }
            .environmentObject(app)
            .environmentObject(app.inventory)
            .environmentObject(app.scanLog)
            .preferredColorScheme(.dark)
        }
    }

    /// The camera picture, or in demo mode (screenshots, no camera) a still picture.
    @ViewBuilder
    private var preview: some View {
        if let pic = app.demoPicture {
            GeometryReader { g in
                Image(uiImage: pic)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(width: g.size.width, height: g.size.height)
                    .onAppear {
                        bridge.demoPicture = pic.size
                        bridge.demoView = g.size
                    }
                    .onChange(of: g.size) { _, s in bridge.demoView = s }
            }
            .background(Color.black)
        } else {
            CameraPreview(session: app.camera.session, bridge: bridge)
        }
    }

    private var pauseBadge: some View {
        VStack(spacing: 6) {
            Image(systemName: "pause.fill").font(.system(size: 34, weight: .bold))
            Text("Paused — tap to resume").font(.subheadline.weight(.semibold))
        }
        .foregroundStyle(.white)
        .padding(20)
        .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 16))
        .allowsHitTesting(false)
    }

    private func cameraErrorView(_ err: String) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "camera.fill").font(.largeTitle).foregroundStyle(Theme.muted)
            Text(err).multilineTextAlignment(.center)
            Button("Try again") { Task { await app.start() } }.buttonStyle(PillButtonStyle(primary: true))
            if let url = URL(string: UIApplication.openSettingsURLString) {
                Link("Open Settings", destination: url).font(.subheadline)
            }
        }
        .padding(24)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 16))
        .padding(30)
    }
}

// MARK: Top bar

private struct TopBar: View {
    @EnvironmentObject var app: AppModel

    var body: some View {
        TopBarContent(camera: app.camera)
    }
}

private struct TopBarContent: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var camera: CameraController

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Circle().fill(app.statusColor).frame(width: 8, height: 8)
                    Text(app.statusText).font(.subheadline.weight(.semibold)).lineLimit(1)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(.ultraThinMaterial, in: Capsule())
                .background(Theme.panel.opacity(0.55), in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(0.08)))
                .overlay(alignment: .bottom) {
                    // Motion meter
                    GeometryReader { g in
                        Capsule().fill(app.statusColor.opacity(0.8))
                            .frame(width: g.size.width * min(1, app.motionLevel * 8), height: 2)
                    }
                    .frame(height: 2)
                    .padding(.horizontal, 12)
                    .padding(.bottom, 3)
                }
                Spacer()
                if camera.hasTorch { TorchButton(camera: camera) }
                if !app.freeMode {
                    IconButton(systemName: "viewfinder", label: "Calibrate") { app.openCalibration() }
                }
                IconButton(systemName: "gearshape.fill", label: "Settings") { app.sheet = .settings }
            }
            if let q = app.quality, app.calibration != nil, !app.freeMode {
                if app.settings.advanced {
                    QualityChips(quality: q)
                } else if q.overall == .bad {
                    QualityChips(quality: q, problemsOnly: true)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 4)
    }
}

// MARK: Bottom bar

private struct BottomBar: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @State private var bump = false

    var body: some View {
        let items = store.items
        let t = totals(items, sites: app.settings.priceSites)
        HStack(alignment: .center, spacing: 10) {
            Button { app.sheet = .inventory } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(store.inventory.copyCount) card\(store.inventory.copyCount == 1 ? "" : "s")")
                        .font(.headline)
                        .contentTransition(.numericText(value: Double(store.inventory.copyCount)))
                    HStack(spacing: 8) {
                        ForEach(t, id: \.site) { s in
                            Text((s.site == .cardkingdom ? "CK\u{00A0}" : "") + formatMoney(s.total, s.currency))
                                .contentTransition(.numericText(value: s.total))
                                .fixedSize()
                        }
                    }
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16))
                .background(Theme.panel.opacity(0.6), in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08)))
                .scaleEffect(bump ? 1.12 : 1)
            }
            .buttonStyle(.plain)
            .background(GeometryReader { g in
                Color.clear
                    .onAppear { app.counterFrame = g.frame(in: .named("root")) }
                    .onChange(of: g.frame(in: .named("root"))) { _, f in app.counterFrame = f }
            })
            .accessibilityLabel("Inventory")
            Spacer()
            if app.undoEntryId != nil {
                Button("Undo") { app.undoLast() }.buttonStyle(PillButtonStyle())
                    .transition(.opacity)
            }
            Button { app.scanNow() } label: { Label("Scan now", systemImage: "camera.viewfinder") }
                .buttonStyle(PillButtonStyle(primary: true))
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .animation(.easeOut(duration: 0.6), value: store.inventory.copyCount)
        .animation(.easeOut, value: app.undoEntryId)
        .onChange(of: app.counterBump) {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            withAnimation(.easeOut(duration: 0.12)) { bump = true }
            withAnimation(.easeOut(duration: 0.2).delay(0.12)) { bump = false }
        }
    }
}

// MARK: Zone overlay

/// Card outline and read regions on the camera picture.
struct ZoneOverlay: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var bridge: PreviewBridge

    private var shapes: [(pts: [CGPoint], color: Color, dashed: Bool)] {
        _ = bridge.revision
        if app.freeMode {
            // The card the last tap found.
            return app.foundQuad.map { [($0.map { bridge.toView($0) }, Theme.good, false)] } ?? []
        }
        guard !app.calibrating, let g = app.geometry else { return [] }
        let W = Double(g.frameW), H = Double(g.frameH)
        let view = { (q: Quad) in q.map { bridge.toView(Point(x: $0.x / W, y: $0.y / H)) } }
        let color: Color = app.userPaused ? Theme.muted : app.motionState == .motion ? Theme.bad : app.motionState == .settling ? Theme.ok : Theme.good
        return [(view(g.quad), color.opacity(0.9), false),
                (view(g.roiQuad(g.cal.collectorRoi)), Theme.accent, true),
                (view(g.roiQuad(g.cal.titleRoi)), Theme.title, true)]
    }

    var body: some View {
        // View points are computed here (main actor); the Canvas renderer only draws them.
        let shapes = self.shapes
        return Canvas { ctx, _ in
            for s in shapes {
                var p = Path()
                p.addLines(s.pts)
                p.closeSubpath()
                ctx.stroke(p, with: .color(s.color), style: StrokeStyle(lineWidth: s.dashed ? 1.5 : 2, dash: s.dashed ? [6, 4] : []))
            }
        }
    }
}

// MARK: Card flight

/// The added card shrinks into the inventory counter.
struct FlightView: View {
    let flight: AppModel.Flight
    let target: CGRect
    let landed: () -> Void
    @State private var t = false

    var body: some View {
        let from = flight.from
        let scale = max(0.06, target.height * 0.9 / max(1, from.height))
        CardImage(url: flight.image, corner: 10)
            .frame(width: from.width, height: from.height)
            .rotationEffect(.degrees(t ? 6 : 0))
            .scaleEffect(t ? scale : 1)
            .opacity(t ? 0.3 : 1)
            .position(x: t ? target.midX : from.midX, y: t ? target.midY : from.midY)
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .onAppear {
                withAnimation(.timingCurve(0.45, 0, 0.2, 1, duration: 0.56)) { t = true }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.58) { landed() }
            }
    }
}
