import CardfallCore
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Mode", selection: $app.settings.scanMode) {
                        ForEach(ScanMode.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                } header: {
                    Text("Scan mode")
                } footer: {
                    Text(app.settings.scanMode.help)
                }
                Section("New scans") {
                    Picker("Status of scanned copies", selection: $app.settings.defaultStatus) {
                        ForEach(CopyStatus.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Picker("Condition", selection: $app.settings.defaultCondition) {
                        ForEach(Condition.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    Toggle(isOn: $app.settings.detectFoil) {
                        VStack(alignment: .leading) {
                            Text("Detect foil")
                            Text("From the ★ next to the set code (off = always non-foil)").font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                }
                Section("Camera") {
                    Picker("Lens", selection: $app.settings.lens) {
                        ForEach(LensChoice.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Toggle(isOn: $app.settings.lockFocus) {
                        VStack(alignment: .leading) {
                            Text("Lock focus after calibrating")
                            Text("The stand never moves: focus is set once on the collector line.").font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                    if !app.camera.label.isEmpty { Text("In use: \(app.camera.label)").font(.caption).foregroundStyle(Theme.muted) }
                }
                Section("Sound & haptics") {
                    Toggle("Price sounds", isOn: $app.settings.sound)
                    VStack(alignment: .leading) {
                        Text("Volume: \(Int((app.settings.volume * 100).rounded()))%")
                        Slider(value: $app.settings.volume, in: 0...1, step: 0.05)
                    }
                    HStack {
                        ForEach([(PriceTier.coin, "Coin < 1"), (.cash, "Cash 1–10"), (.jackpot, "Jackpot > 10"), (.none, "No price")], id: \.0) { item in
                            Button(item.1) { app.sound.play(item.0.effect) }
                                .font(.caption)
                                .buttonStyle(.bordered)
                        }
                    }
                    Toggle("Haptics", isOn: $app.settings.haptics)
                }
                Section("Review") {
                    VStack(alignment: .leading) {
                        Text(String(format: "Review window: %.1f s", Double(app.settings.reviewMs) / 1000))
                        Slider(value: Binding(get: { Double(app.settings.reviewMs) }, set: { app.settings.reviewMs = Int($0) }), in: 500...5000, step: 250)
                    }
                }
                Section {
                    Toggle(isOn: $app.settings.advanced) {
                        VStack(alignment: .leading) {
                            Text("Advanced").bold()
                            Text("Scan log, detection tuning and debug tools").font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                }
                if app.settings.advanced { advanced }
                Section { CreditFooter(advanced: app.settings.advanced) }
                    .listRowBackground(Color.clear)
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }

    @ViewBuilder
    private var advanced: some View {
        Section("Scan log") {
            Text("Every capture with OCR text, crops and the decision trail; export the debug JSON from there.")
                .font(.caption).foregroundStyle(Theme.muted)
            Button("Open scan log") { app.sheet = .log }
        }
        Section("Camera") {
            Text("Stream: \(app.frameSize.w)×\(app.frameSize.h)").font(.caption).foregroundStyle(Theme.muted)
            Picker("Resolution", selection: $app.settings.resolution) {
                Text("1080p (fast)").tag(1080)
                Text("4K (sharpest text)").tag(2160)
            }
            Text("Switching lens or resolution may shift the picture — recalibrate if the boxes no longer line up.")
                .font(.caption).foregroundStyle(Theme.muted)
        }
        Section("Motion detection") {
            Picker("Sensitivity", selection: $app.settings.sensitivity) {
                Text("Low (ignore small movement)").tag(Sensitivity.low)
                Text("Medium").tag(Sensitivity.medium)
                Text("High").tag(Sensitivity.high)
            }
            VStack(alignment: .leading) {
                Text("Still time before capture: \(app.settings.stableMs) ms")
                Slider(value: Binding(get: { Double(app.settings.stableMs) }, set: { app.settings.stableMs = Int($0) }), in: 150...1000, step: 50)
            }
        }
        Section("Debug") {
            Toggle("Show OCR debug info in the review window", isOn: $app.settings.showDebug)
            Text("Read regions and measurements: Calibrate → Details.").font(.caption).foregroundStyle(Theme.muted)
        }
    }
}

struct ScanLogView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var log: ScanLogStore
    @Environment(\.dismiss) private var dismiss
    @State private var share: ShareItem?
    @State private var confirmClear = false

    var body: some View {
        NavigationStack {
            List {
                Section { stats }
                if log.entries.isEmpty { Text("No scans yet.").foregroundStyle(Theme.muted) }
                ForEach(log.entries.reversed()) { e in
                    NavigationLink { ScanEntryDetail(entry: e) } label: { row(e) }
                }
            }
            .navigationTitle("Scan log")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Close") { dismiss() } }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button("Export") { if let url = app.debugExport() { share = ShareItem(url: url) } }
                    Button("Clear", role: .destructive) { confirmClear = true }
                }
            }
            .confirmationDialog("Clear the whole scan log?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Clear", role: .destructive) { log.clear() }
            }
            .sheet(item: $share) { s in ActivityView(url: s.url).ignoresSafeArea() }
        }
    }

    private var stats: some View {
        let s = scanStats(log.entries)
        let pct = { (n: Int) in s.total > 0 ? Int((Double(n) * 100 / Double(s.total)).rounded()) : 0 }
        return VStack(alignment: .leading, spacing: 4) {
            Text("\(s.total) scans").font(.headline)
            Text("set+number \(s.setNumber) (\(pct(s.setNumber))%)").foregroundStyle(Theme.good)
            HStack {
                Text("by name \(s.name)")
                Text("picker \(s.choose)").foregroundStyle(Theme.ok)
                Text("failed \(s.failed)").foregroundStyle(Theme.bad)
                Text("edited \(s.edited)")
            }
        }
        .font(.caption)
    }

    private func row(_ e: ScanEntry) -> some View {
        HStack(spacing: 10) {
            if let small = e.card?.imageSmall, let url = URL(string: small) {
                AsyncImage(url: url) { $0.resizable().aspectRatio(contentMode: .fit) } placeholder: { Theme.panel2 }
                    .frame(width: 36, height: 50).clipShape(RoundedRectangle(cornerRadius: 3))
            } else {
                DataImage(url: e.thumb).frame(width: 36, height: 50)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(e.card?.name ?? "Not recognised").font(.subheadline.weight(.semibold)).lineLimit(1)
                HStack(spacing: 4) {
                    if let c = e.card { Text("\(c.set.uppercased()) #\(c.number)") }
                    if e.finish != .nonfoil { Text(e.finish.rawValue).foregroundStyle(Theme.foil) }
                    Text(e.method?.rawValue ?? e.status.rawValue)
                    if e.edited { Text("edited") }
                }
                .font(.caption2)
                Text("read: \(e.parsed.set ?? "?") #\(e.parsed.number ?? "?") \(e.parsed.lang ?? "") · q \(e.quality?.overall ?? "?") · \(e.ms) ms")
                    .font(.caption2).foregroundStyle(Theme.muted)
            }
            Spacer()
            if let p = e.prices {
                VStack(alignment: .trailing) {
                    if let usd = p["usd"] ?? nil { Text("$\(usd)") }
                    if let eur = p["eur"] ?? nil { Text("\(eur) €") }
                }
                .font(.caption.monospacedDigit())
            }
        }
    }
}

struct ScanEntryDetail: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    let entry: ScanEntry

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                DataImage(url: entry.thumb).frame(maxHeight: 220)
                DataImage(url: entry.crops.collector)
                DataImage(url: entry.crops.collectorOcr)
                ForEach(Array(entry.ocr.collector.enumerated()), id: \.offset) { item in
                    let o = item.element
                    Text("[\(o.pass) \(o.confidence)%] \(o.text.isEmpty ? "∅" : o.text)").font(.caption.monospaced())
                }
                DataImage(url: entry.crops.title)
                if let t = entry.ocr.title { Text("[title] \(t.isEmpty ? "∅" : t) → \(entry.ocr.titleQuery ?? "")").font(.caption.monospaced()) }
                if let q = entry.quality {
                    Text("quality: focus \(q.sharpness, specifier: "%.3f") · contrast \(q.contrast) · glare \(q.glare * 100, specifier: "%.1f")% · \(q.pxPerMm, specifier: "%.2f") px/mm")
                        .font(.caption2.monospaced())
                }
                Text(entry.log.joined(separator: "\n")).font(.caption2.monospaced()).foregroundStyle(Theme.muted)
                Button(entry.inventory != nil ? "Undo scan (remove from inventory)" : "Remove from log", role: .destructive) {
                    let had = entry.inventory.flatMap { app.inventory.inventory.findCopy($0.copyId) } != nil
                    app.undo(entryId: entry.id)
                    app.showToast(had ? "Scan undone — card removed from inventory" : "Scan removed from the log")
                    dismiss()
                }
                .padding(.top, 8)
            }
            .textSelection(.enabled)
            .padding()
        }
        .navigationTitle(entry.card?.name ?? "Not recognised")
        .navigationBarTitleDisplayMode(.inline)
    }
}
