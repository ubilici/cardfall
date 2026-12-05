import CardfallCore
import SwiftUI
import UIKit

// MARK: Quality chips

extension Level {
    var color: Color {
        switch self {
        case .good: return Theme.good
        case .ok: return Theme.ok
        case .bad: return Theme.bad
        }
    }

    var word: String {
        switch self {
        case .good: return "Good"
        case .ok: return "OK"
        case .bad: return "Poor"
        }
    }
}

enum QualityText {
    static let names = ["sharpness": "Focus", "contrast": "Contrast", "glare": "Glare", "resolution": "Resolution"]
    static let problems = ["sharpness": "Blurry", "contrast": "Too dark", "glare": "Glare", "resolution": "Text too small"]
    static let hints: [String: [Level: String]] = [
        "sharpness": [.ok: "Slightly soft focus.", .bad: "Blurry: recalibrate to refocus, and check the phone is steady."],
        "contrast": [.ok: "Contrast is low — more light helps.", .bad: "Too dark / flat: add light over the scanning zone or turn on the torch."],
        "glare": [.ok: "Some glare on the text.", .bad: "Glare on the text: move or diffuse the light, avoid a direct reflection."],
        "resolution": [.ok: "Text is small in the picture.", .bad: "Text too small: zoom in, use 4K (Settings → Advanced) or lower the phone."],
    ]

    static func value(_ k: String, _ q: Quality) -> String {
        switch k {
        case "sharpness": return String(format: "%.2f", q.sharpness)
        case "contrast": return "\(q.contrast)"
        case "glare": return String(format: "%.1f%%", q.glare * 100)
        default: return String(format: "%.1f px/mm", q.pxPerMm)
        }
    }
}

struct QualityChips: View {
    let quality: Quality
    var detailed = false
    var problemsOnly = false

    var body: some View {
        let keys = quality.levels.all.filter { !problemsOnly || $0.1 == .bad }
        HStack(spacing: 4) {
            ForEach(keys, id: \.0) { item in
                let k = item.0, level = item.1
                HStack(spacing: 3) {
                    Text(problemsOnly ? QualityText.problems[k]! : QualityText.names[k]!).bold()
                    if detailed { Text(QualityText.value(k, quality)).monospacedDigit() }
                }
                .font(.caption2)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .foregroundStyle(level.color)
                .background(level.color.opacity(0.15), in: Capsule())
                .overlay(Capsule().stroke(level.color.opacity(0.5), lineWidth: 1))
            }
        }
    }
}

struct QualityDetail: View {
    let quality: Quality

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Read quality: \(quality.overall.word)").font(.subheadline.bold()).foregroundStyle(quality.overall.color)
            QualityChips(quality: quality, detailed: true)
            ForEach(quality.levels.all.filter { $0.1 != .good }, id: \.0) { item in
                Text("• " + (QualityText.hints[item.0]?[item.1] ?? "")).font(.caption).foregroundStyle(Theme.muted)
            }
        }
    }
}

// MARK: Card image

/// Scryfall image with a placeholder card shape; the foil finish gets a moving rainbow sheen.
struct CardImage: View {
    let url: URL?
    var foil = false
    var corner: CGFloat = 12

    var body: some View {
        AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.2))) { phase in
            switch phase {
            case .success(let img): img.resizable().aspectRatio(contentMode: .fit)
            default: RoundedRectangle(cornerRadius: corner).fill(Theme.panel2).overlay(ProgressView().opacity(phase.error == nil ? 1 : 0))
            }
        }
        .aspectRatio(63.0 / 88.0, contentMode: .fit)
        .overlay { if foil { FoilSheen().clipShape(RoundedRectangle(cornerRadius: corner)) } }
        .clipShape(RoundedRectangle(cornerRadius: corner))
    }
}

struct FoilSheen: View {
    @State private var phase = false

    var body: some View {
        GeometryReader { g in
            LinearGradient(colors: [.clear, Color(hex: 0xFF7EB3).opacity(0.35), Color(hex: 0xFFD166).opacity(0.35), Color(hex: 0x7AFCFF).opacity(0.35),
                                    Color(hex: 0xB388FF).opacity(0.35), .clear],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
                .frame(width: g.size.width * 2, height: g.size.height * 2)
                .offset(x: phase ? 0 : -g.size.width, y: phase ? 0 : -g.size.height)
                .blendMode(.screen)
                .allowsHitTesting(false)
                .onAppear {
                    guard !UIAccessibility.isReduceMotionEnabled else { return }
                    withAnimation(.easeInOut(duration: 2.4).repeatForever(autoreverses: true)) { phase = true }
                }
        }
    }
}

/// Burst of sparkles (jackpot price).
struct Sparkles: View {
    let trigger: Int
    @State private var particles: [(id: Int, angle: Double, dist: Double, size: Double)] = []
    @State private var fly = false

    var body: some View {
        ZStack {
            ForEach(particles, id: \.id) { p in
                Image(systemName: "sparkle")
                    .font(.system(size: p.size))
                    .foregroundStyle(Theme.ok)
                    .offset(x: fly ? cos(p.angle) * p.dist : 0, y: fly ? sin(p.angle) * p.dist : 0)
                    .opacity(fly ? 0 : 1)
                    .scaleEffect(fly ? 1.2 : 0.4)
            }
        }
        .allowsHitTesting(false)
        .onChange(of: trigger) {
            particles = (0..<18).map { i in (i + trigger * 100, Double.random(in: 0..<(2 * .pi)), Double.random(in: 80...170), Double.random(in: 10...22)) }
            fly = false
            withAnimation(.easeOut(duration: 0.9)) { fly = true }
        }
    }
}

// MARK: Share sheet

struct ShareItem: Identifiable {
    let id = UUID()
    let url: URL
}

struct ActivityView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

// MARK: Styles

struct PillButtonStyle: ButtonStyle {
    var primary = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .foregroundStyle(primary ? Color.black : Theme.text)
            .background(primary ? Theme.accent : Theme.panel2, in: Capsule())
            .overlay(Capsule().stroke(Theme.line, lineWidth: primary ? 0 : 1))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

struct IconButton: View {
    let systemName: String
    var active = false
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 40, height: 40)
                .foregroundStyle(active ? Color.black : Theme.text)
                .background(active ? Theme.ok : Theme.panel.opacity(0.85), in: Circle())
        }
        .accessibilityLabel(label)
    }
}

func priceText(_ s: String?, _ currency: Currency) -> String {
    formatMoney(s.flatMap(Double.init), currency)
}

struct CreditFooter: View {
    var advanced = false

    var body: some View {
        VStack(spacing: 4) {
            HStack(spacing: 0) {
                Text("Developed by ")
                Link("ugurhan", destination: Config.authorURL)
                Text(" · v\(Config.version)")
            }
            if advanced { Text("build \(Config.version) (\(Config.build))").monospacedDigit() }
        }
        .font(.caption)
        .foregroundStyle(Theme.muted)
        .frame(maxWidth: .infinity)
    }
}
