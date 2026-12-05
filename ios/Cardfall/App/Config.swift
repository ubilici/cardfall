import CardfallVision
import SwiftUI

enum Config {
    static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }
    static var build: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0" }

    /// Card Kingdom price shards published daily by the web app's Pages workflow.
    static let ckBase = URL(string: "https://ubilici.github.io/cardfall/prices/ck/")!
    static let authorURL = URL(string: "https://github.com/ubilici")!

    /// Output density of OCR crops: ~24 px/mm puts the collector text at ~30 px cap height.
    static let ocrPxPerMm = VisionCollector.pxPerMm
    static let averageFrames = 4
}

/// Colours of the web app (dark theme).
enum Theme {
    static let bg = Color(hex: 0x0D0F14)
    static let panel = Color(hex: 0x161A22)
    static let panel2 = Color(hex: 0x1F2430)
    static let line = Color(hex: 0x2B3242)
    static let text = Color(hex: 0xE8ECF4)
    static let muted = Color(hex: 0x8892A6)
    static let accent = Color(hex: 0x4CC9F0)
    static let good = Color(hex: 0x3DDC97)
    static let ok = Color(hex: 0xFFD166)
    static let bad = Color(hex: 0xFF5D5D)
    static let title = Color(hex: 0xF72585)
    static let foil = LinearGradient(colors: [Color(hex: 0xFF7EB3), Color(hex: 0xFFD166), Color(hex: 0x7AFCFF), Color(hex: 0xB388FF)],
                                     startPoint: .leading, endPoint: .trailing)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}
