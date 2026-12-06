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
                .background { if active { Circle().fill(Theme.ok) } else { Circle().fill(.ultraThinMaterial).overlay(Circle().fill(Theme.panel.opacity(0.55))) } }
                .overlay(Circle().stroke(Color.white.opacity(active ? 0 : 0.08)))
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
        VStack(spacing: 12) {
            MoxMark().frame(width: 87)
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
        }
        .padding(.top, 12)
        .padding(.bottom, 4)
        .frame(maxWidth: .infinity)
    }
}

/// Mox, the mascot, in holographic foil (transparent background) with a slow light sweep.
struct MoxMark: View {
    @State private var sweep = false

    var body: some View {
        let mox = Image("MoxFoil").resizable().scaledToFit()
        mox
            .overlay {
                GeometryReader { g in
                    LinearGradient(colors: [.clear, .white.opacity(0.6), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: g.size.width * 0.45, height: g.size.height * 1.6)
                        .rotationEffect(.degrees(18))
                        .offset(x: sweep ? g.size.width * 1.1 : -g.size.width * 0.6, y: -g.size.height * 0.3)
                }
                .mask(mox)
                .blendMode(.plusLighter)
                .allowsHitTesting(false)
            }
            .shadow(color: Color(hex: 0xA57CFF).opacity(0.35), radius: 16)
            .onAppear {
                guard !UIAccessibility.isReduceMotionEnabled else { return }
                withAnimation(.easeInOut(duration: 2.8).delay(0.6).repeatForever(autoreverses: false)) { sweep = true }
            }
            .accessibilityLabel("Mox, the Cardfall mascot")
    }
}

// MARK: Stores

extension Site {
    /// Badge colour close to the store's own.
    var markColor: Color {
        switch self {
        case .cardmarket: return Color(hex: 0x1B3A6B)
        case .tcgplayer: return Color(hex: 0x0B2F57)
        case .cardkingdom: return Color(hex: 0xB3192B)
        }
    }
}

struct SiteMark: View {
    let site: Site

    var body: some View {
        // The store's full name (one width for all three, so the prices line up).
        Text(site.name)
            .font(.system(size: 11, weight: .heavy))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .foregroundStyle(.white)
            .padding(.horizontal, 6)
            .frame(width: 92, height: 22)
            .background(site.markColor, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(site == .tcgplayer ? Color(hex: 0x24507E) : .clear, lineWidth: 1))
            .accessibilityLabel(site.name)
    }
}

/// "Go ↗": opens the card's page on a store; dimmed while the link is unknown.
struct GoButton: View {
    let site: Site
    let url: URL?

    var body: some View {
        let label = Text("Go ↗").font(.caption.bold()).lineLimit(1).fixedSize()
            .padding(.horizontal, 10).padding(.vertical, 4)
        if let url {
            Link(destination: url) {
                label.foregroundStyle(Theme.accent)
                    .background(Theme.accent.opacity(0.1), in: Capsule())
                    .overlay(Capsule().stroke(Color(hex: 0x2F5D70), lineWidth: 1))
            }
            .accessibilityLabel("Open on \(site.name)")
        } else {
            label.foregroundStyle(Theme.muted).overlay(Capsule().stroke(Theme.line, lineWidth: 1)).opacity(0.5)
        }
    }
}

/// One price row: mark · price · Go ↗. `value` nil + `loading` = still loading.
struct PriceLine: View {
    let site: Site
    let value: Double?
    var loading = false
    let url: URL?

    var body: some View {
        HStack(spacing: 10) {
            SiteMark(site: site)
            Text(loading ? "…" : formatMoney(value, site.currency))
                .font(.body.bold().monospacedDigit()).lineLimit(1)
            Spacer(minLength: 8)
            GoButton(site: site, url: site == .cardmarket ? url.flatMap { URL(string: cleanCardmarketLink($0.absoluteString)) } : url)
        }
        .frame(minHeight: 28)
    }
}

/// "▲ $1.20 (+4.6%)" in the good / bad colour; `stacked` puts the percentage on its own line.
struct ChangeLabel: View {
    let change: Double
    let pct: Double
    let currency: Currency
    var stacked = false

    var body: some View {
        if abs(change) < 0.005 {
            Text("no change").foregroundStyle(Theme.muted)
        } else {
            let up = change > 0
            let money = "\(up ? "▲" : "▼") \(formatMoney(abs(change), currency))"
            let p = String(format: "%@%.1f%%", up ? "+" : "−", abs(pct * 100))
            if stacked {
                VStack(alignment: .trailing, spacing: 1) {
                    Text(money).font(.subheadline.bold().monospacedDigit()).foregroundStyle(up ? Theme.good : Theme.bad)
                    Text(p).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.muted)
                }
            } else {
                Text("\(money) (\(p))").font(.subheadline.bold().monospacedDigit()).foregroundStyle(up ? Theme.good : Theme.bad)
            }
        }
    }
}

/// A short "done" check mark over a screen (import finished, backup restored).
struct SuccessHUD: View {
    let text: String
    @State private var shown = false

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 46, weight: .semibold))
                .foregroundStyle(Theme.good)
                .symbolEffect(.bounce, value: shown)
            Text(text)
                .font(.subheadline.weight(.semibold))
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 26)
        .padding(.vertical, 20)
        .frame(minWidth: 170)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22))
        .background(Theme.panel2.opacity(0.6), in: RoundedRectangle(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.08)))
        .shadow(color: .black.opacity(0.4), radius: 18, y: 6)
        .allowsHitTesting(false)
        .accessibilityElement(children: .combine)
        .onAppear { shown = true }
    }
}

