import SwiftUI
import UIKit

/// Torch button: tap = on / off, long press = brightness panel. While on, a ring shows the brightness.
struct TorchButton: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var camera: CameraController

    var body: some View {
        let on = camera.torchOn
        Image(systemName: on ? "flashlight.on.fill" : "flashlight.off.fill")
            .font(.system(size: 17, weight: .semibold))
            .frame(width: 40, height: 40)
            .foregroundStyle(on ? Color.black : Theme.text)
            .background { if on { Circle().fill(Theme.ok) } else { Circle().fill(.ultraThinMaterial).overlay(Circle().fill(Theme.panel.opacity(0.55))) } }
            .overlay {
                // Brightness ring, clockwise from the top.
                Circle()
                    .trim(from: 0, to: on ? CGFloat(app.settings.torchLevel) : 0)
                    .stroke(Color.white, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .padding(-3)
                    .opacity(on ? 0.9 : 0)
            }
            .contentShape(Circle())
            .onTapGesture { app.toggleTorch() }
            .onLongPressGesture(minimumDuration: 0.35) {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                app.torchPanel = true
            }
            .accessibilityElement()
            .accessibilityLabel("Torch")
            .accessibilityValue(on ? "On, \(Int((app.settings.torchLevel * 100).rounded())) percent" : "Off")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { app.toggleTorch() }
            .accessibilityAction(named: "Brightness") { app.torchPanel = true }
    }
}

/// Brightness panel in the style of the system flashlight control: a tall slider filled from the bottom,
/// drag anywhere on it to set the level (dragging also turns the torch on), presets and an on / off switch.
struct TorchPanel: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var camera: CameraController
    @State private var dragLevel: Double?

    private let sliderH: CGFloat = 220
    private let presets: [Double] = [0.25, 0.5, 0.75, 1]

    var body: some View {
        let level = dragLevel ?? app.settings.torchLevel
        let on = camera.torchOn || app.torchWanted
        ZStack(alignment: .topTrailing) {
            Color.black.opacity(0.45)
                .ignoresSafeArea()
                .onTapGesture { app.torchPanel = false }
            VStack(spacing: 14) {
                HStack {
                    Text("Torch").font(.headline)
                    Spacer()
                    Text(on ? "\(Int((level * 100).rounded()))%" : "Off")
                        .font(.headline.monospacedDigit())
                        .foregroundStyle(on ? Theme.ok : Theme.muted)
                        .contentTransition(.numericText(value: on ? level : 0))
                }
                slider(level: level, on: on)
                HStack(spacing: 6) {
                    ForEach(presets, id: \.self) { p in
                        let sel = on && abs(level - p) < 0.01
                        Button {
                            set(p)
                        } label: {
                            Text("\(Int(p * 100))")
                                .font(.caption.weight(.semibold).monospacedDigit())
                                .frame(maxWidth: .infinity, minHeight: 30)
                                .foregroundStyle(sel ? Color.black : Theme.text)
                                .background(sel ? Theme.ok : Theme.panel2, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(Int(p * 100)) percent")
                    }
                }
                Button {
                    app.setTorch(!on)
                } label: {
                    Label(on ? "Turn off" : "Turn on", systemImage: on ? "flashlight.off.fill" : "flashlight.on.fill")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .foregroundStyle(on ? Theme.text : Color.black)
                        .background(on ? Theme.panel2 : Theme.ok, in: Capsule())
                }
                .buttonStyle(.plain)
                Text("Less light means less glare on foils and glossy sleeves.")
                    .font(.caption2)
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(16)
            .frame(width: 200)
            .background(Theme.panel.opacity(0.97), in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).stroke(Theme.line))
            .shadow(color: .black.opacity(0.5), radius: 20, y: 8)
            .padding(.top, 56)
            .padding(.trailing, 12)
        }
        .animation(.easeOut(duration: 0.15), value: on)
    }

    private func slider(level: Double, on: Bool) -> some View {
        let shown = on ? level : 0
        return ZStack(alignment: .bottom) {
            RoundedRectangle(cornerRadius: 30).fill(Color.white.opacity(0.1))
            // Beam: brighter and wider with the level.
            Rectangle()
                .fill(LinearGradient(colors: [Color.white, Color(hex: 0xFFF3C4)], startPoint: .top, endPoint: .bottom))
                .frame(height: sliderH * shown)
            VStack(spacing: 0) {
                Image(systemName: on ? "flashlight.on.fill" : "flashlight.off.fill")
                    .font(.system(size: 26, weight: .semibold))
                    .foregroundStyle(shown > 0.12 ? Color.black.opacity(0.75) : Theme.muted)
                    .padding(.bottom, 18)
            }
        }
        .frame(width: 92, height: sliderH)
        .clipShape(RoundedRectangle(cornerRadius: 30))
        .overlay(RoundedRectangle(cornerRadius: 30).stroke(Theme.line))
        .contentShape(RoundedRectangle(cornerRadius: 30))
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { v in
                    let l = min(1, max(0.05, 1 - Double(v.location.y / sliderH)))
                    dragLevel = l
                    set(l)
                }
                .onEnded { _ in dragLevel = nil }
        )
        .accessibilityElement()
        .accessibilityLabel("Torch brightness")
        .accessibilityValue(on ? "\(Int((level * 100).rounded())) percent" : "Off")
        .accessibilityAdjustableAction { dir in
            switch dir {
            case .increment: set(min(1, level + 0.1))
            case .decrement: set(max(0.05, level - 0.1))
            @unknown default: break
            }
        }
    }

    /// Sets the level and turns the torch on (like the system control).
    private func set(_ l: Double) {
        let wasOn = app.torchWanted
        app.setTorchLevel(l)
        if !wasOn { app.setTorch(true) }
    }
}
