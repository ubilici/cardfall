import CardfallCore
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                Section {
                    Picker("Mode", selection: $app.settings.scanMode) {
                        ForEach(ScanMode.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                } header: {
                    SectionTitle("Scan mode", "viewfinder")
                } footer: {
                    Text(app.settings.scanMode.help)
                }
                Section {
                    Picker("Status of scanned copies", selection: $app.settings.defaultStatus) {
                        ForEach(CopyStatus.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Picker("Condition", selection: $app.settings.defaultCondition) {
                        ForEach(Condition.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    Toggle(isOn: $app.settings.detectFoil) {
                        RowText("Detect foil", "From the ★ next to the set code (off = always non-foil)")
                    }
                } header: {
                    SectionTitle("New scans", "rectangle.stack.badge.plus")
                }
                Section {
                    Picker("Lens", selection: $app.settings.lens) {
                        ForEach(LensChoice.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Toggle(isOn: $app.settings.lockFocus) {
                        RowText("Lock focus after calibrating", "The stand never moves: focus is set once on the collector line.")
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Label("Torch brightness", systemImage: "flashlight.on.fill")
                            Spacer()
                            Text("\(Int((app.settings.torchLevel * 100).rounded()))%").monospacedDigit().foregroundStyle(Theme.muted)
                        }
                        Slider(value: Binding(get: { app.settings.torchLevel }, set: { app.setTorchLevel($0) }), in: 0.05...1, step: 0.05)
                    }
                } header: {
                    SectionTitle("Camera", "camera")
                } footer: {
                    Text("The camera is off while this screen is open. Tap the torch button on the scanner to switch it on; hold it to set the brightness.")
                }
                PriceSourcesSection()
                Section {
                    Toggle("Price sounds", isOn: $app.settings.sound)
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Label("Volume", systemImage: "speaker.wave.2.fill")
                            Spacer()
                            Text("\(Int((app.settings.volume * 100).rounded()))%").monospacedDigit().foregroundStyle(Theme.muted)
                        }
                        Slider(value: $app.settings.volume, in: 0...1, step: 0.05)
                    }
                    SoundPreviews().id("sound")
                    Toggle("Haptics", isOn: $app.settings.haptics)
                } header: {
                    SectionTitle("Sound & haptics", "speaker.wave.2")
                }
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("Review window")
                            Spacer()
                            Text(String(format: "%.1f s", Double(app.settings.reviewMs) / 1000)).monospacedDigit().foregroundStyle(Theme.muted)
                        }
                        Slider(value: Binding(get: { Double(app.settings.reviewMs) }, set: { app.settings.reviewMs = Int($0) }), in: 500...5000, step: 250)
                    }
                } header: {
                    SectionTitle("Review", "rectangle.on.rectangle")
                } footer: {
                    Text("How long a scanned card stays on screen before it is added.")
                }
                Section {
                    Toggle(isOn: $app.settings.advanced) {
                        RowText("Advanced", "Scan log, price data, detection tuning and debug tools", bold: true)
                    }
                }
                if app.settings.advanced { advanced }
                Section { CreditFooter(advanced: app.settings.advanced) }
                    .listRowBackground(Color.clear)
                    .id("footer")
            }
            .onChange(of: app.demoRoute) { _, r in
                if case .settings(let id) = r { withAnimation { proxy.scrollTo(id, anchor: id == "footer" ? .bottom : .center) } }
            }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .tint(Theme.accent)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() }.bold() }
        }
    }

    @ViewBuilder
    private var advanced: some View {
        Section {
            Text("Every capture with OCR text, crops and the decision trail; export the debug JSON from there.")
                .font(.caption).foregroundStyle(Theme.muted)
            Button { app.sheet = .log } label: { Label("Open scan log", systemImage: "list.bullet.rectangle") }
        } header: {
            SectionTitle("Scan log", "list.bullet.rectangle")
        }
        PriceDataSection().id("prices")
        Section {
            LabeledContent("Stream", value: "\(app.frameSize.w)×\(app.frameSize.h)")
            Picker("Resolution", selection: $app.settings.resolution) {
                Text("1080p (fast)").tag(1080)
                Text("4K (sharpest text)").tag(2160)
            }
        } header: {
            SectionTitle("Camera stream", "video")
        } footer: {
            Text("Switching lens or resolution may shift the picture — recalibrate if the boxes no longer line up.")
        }
        Section {
            Picker("Sensitivity", selection: $app.settings.sensitivity) {
                Text("Low (ignore small movement)").tag(Sensitivity.low)
                Text("Medium").tag(Sensitivity.medium)
                Text("High").tag(Sensitivity.high)
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Still time before capture")
                    Spacer()
                    Text("\(app.settings.stableMs) ms").monospacedDigit().foregroundStyle(Theme.muted)
                }
                Slider(value: Binding(get: { Double(app.settings.stableMs) }, set: { app.settings.stableMs = Int($0) }), in: 150...1000, step: 50)
            }
        } header: {
            SectionTitle("Motion detection", "waveform.path.ecg")
        }
        Section {
            Toggle("Show OCR debug info in the review window", isOn: $app.settings.showDebug)
        } header: {
            SectionTitle("Debug", "ladybug")
        } footer: {
            Text("Read regions and measurements: Calibrate → Details.")
        }
    }
}

/// Section header: small icon + title.
private struct SectionTitle: View {
    let title: String
    let icon: String

    init(_ title: String, _ icon: String) {
        self.title = title
        self.icon = icon
    }

    var body: some View {
        Label(title, systemImage: icon)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.muted)
            .textCase(nil)
    }
}

/// Title with a caption under it (toggle rows).
private struct RowText: View {
    let title: String
    let detail: String
    var bold = false

    init(_ title: String, _ detail: String, bold: Bool = false) {
        self.title = title
        self.detail = detail
        self.bold = bold
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).fontWeight(bold ? .semibold : .regular)
            Text(detail).font(.caption).foregroundStyle(Theme.muted)
        }
    }
}

/// The four price sounds as equal tiles (icon, name, range) that fit one row on every phone.
private struct SoundPreviews: View {
    @EnvironmentObject var app: AppModel

    private let items: [(tier: PriceTier, icon: String, name: String, range: String)] = [
        (.coin, "centsign.circle.fill", "Coin", "< 1"),
        (.cash, "banknote.fill", "Cash", "1–10"),
        (.jackpot, "crown.fill", "Jackpot", "> 10"),
        (.none, "questionmark.circle.fill", "No price", "–"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Preview").font(.caption).foregroundStyle(Theme.muted)
            HStack(spacing: 6) {
                ForEach(items, id: \.tier) { item in
                    Button {
                        app.sound.play(item.tier.effect)
                    } label: {
                        VStack(spacing: 3) {
                            Image(systemName: item.icon).font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(item.tier == .jackpot ? Theme.ok : item.tier == .none ? Theme.muted : Theme.accent)
                            Text(item.name).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                            Text(item.range).font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, minHeight: 64)
                        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.line))
                        .contentShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Play \(item.name) sound")
                }
            }
        }
        .padding(.vertical, 4)
    }
}

/// Settings → Price sources: one switch per store. Off = its prices are hidden, left out of the totals and not used
/// for the price sound. The last store that is on cannot be switched off.
private struct PriceSourcesSection: View {
    @EnvironmentObject var app: AppModel

    var body: some View {
        let on = app.settings.priceSites
        Section {
            ForEach(Site.allCases, id: \.self) { site in
                Toggle(isOn: Binding(get: { on.contains(site) }, set: { want in
                    app.settings.sites = Site.allCases.filter { $0 == site ? want : on.contains($0) }
                })) {
                    RowText(site.name, "\(site.currency.rawValue) prices")
                }
                .disabled(on == [site])
            }
        } header: {
            SectionTitle("Price sources", "storefront")
        } footer: {
            Text("Stores whose prices are shown in the review and the inventory, counted in the totals and used for the price sound. Movers and the 7-day change need TCGplayer.")
        }
    }
}

/// Settings → Advanced → Price data: which MTGJSON extract is in use, and a manual update.
private struct PriceDataSection: View {
    @EnvironmentObject var app: AppModel

    var body: some View {
        Section {
            LabeledContent("MTGJSON prices of", value: app.priceMeta.map { formatDay($0.date) } ?? "–")
            if let g = app.priceMeta?.generatedAt.flatMap(parseISO) {
                LabeledContent("Published") {
                    Text(g, format: .relative(presentation: .named)).foregroundStyle(Theme.muted)
                }
            }
            if let n = app.priceMeta?.count {
                LabeledContent("Printings", value: n.formatted())
            }
            Button {
                Task { await app.updatePrices() }
            } label: {
                // While updating, a small spinner takes the icon's place.
                if app.updatingPrices {
                    Label { Text("Updating…") } icon: { ProgressView().controlSize(.small) }
                } else {
                    Label("Update now", systemImage: "arrow.triangle.2.circlepath")
                }
            }
            .disabled(app.updatingPrices)
        } header: {
            SectionTitle("Price data", "chart.line.uptrend.xyaxis")
        } footer: {
            Text("Cardmarket, TCGplayer and Card Kingdom prices and their 90-day history come from MTGJSON, which updates once a day; Cardfall republishes them every morning. Update now loads the newest copy and re-prices your whole inventory.")
        }
    }

    private func formatDay(_ iso: String) -> String {
        guard let d = parseISO(iso + "T12:00:00Z") else { return iso }
        return d.formatted(date: .abbreviated, time: .omitted)
    }
}

private func parseISO(_ s: String) -> Date? {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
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
