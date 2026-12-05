import SwiftUI

@main
struct CardfallApp: App {
    @StateObject private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ScannerView()
                .environmentObject(app)
                .environmentObject(app.inventory)
                .environmentObject(app.scanLog)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .task { await app.start() }
                .onChange(of: phase) { _, p in app.scenePhaseChanged(p) }
        }
    }
}
