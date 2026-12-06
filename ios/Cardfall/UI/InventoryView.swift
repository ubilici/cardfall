import CardfallCore
import Charts
import SwiftUI
import UniformTypeIdentifiers

/// The inventory: search, sort, per-site totals, Top 10, card sheet, CSV import/export and backups.
struct InventoryView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss

    @State private var text = ""
    @State private var openItem: KeyBox?
    @State private var share: ShareItem?
    /// What the file picker is open for. Kept apart from `showImporter`: the picker sets `isPresented` to
    /// false before its completion runs, so the kind must survive that.
    @State private var importKind: ImportKind = .csv
    @State private var showImporter = false
    @State private var showTop = false
    @State private var showMovers = false
    @State private var ckNote = ""
    @State private var pendingCsv: (rows: [ImportRow], skipped: Int, name: String)?
    @State private var pendingRestore: BackupFile?
    @State private var importResult: ImportResult?
    @State private var busy: String?
    /// A failed import or restore: an alert that says why.
    @State private var failure: Failure?
    /// A finished import or restore: a short check mark over the list.
    @State private var success: String?

    struct Failure: Identifiable {
        let id = UUID()
        let title: String
        let message: String
    }

    enum ImportKind: Identifiable {
        case csv, backup
        var id: Int { self == .csv ? 0 : 1 }
    }

    struct ImportResult: Identifiable {
        let id = UUID()
        let added: Int
        let entries: Int
        let notFound: [ImportRow]
    }

    // The All / Keep / For sale tabs are off for now (they may come back): the list shows every copy.
    private let status: CopyStatus? = nil

    private var list: [InventoryItem] {
        sortItems(store.items.filter { matches($0, InventoryFilter(text: text.isEmpty ? nil : text, status: status)) }, app.settings.inventorySort,
                  sites: app.settings.priceSites)
    }

    private func qty(_ i: InventoryItem) -> Int { i.copies.count }

    var body: some View {
        NavigationStack {
            let list = list
            List {
                Section { summary(list) }
                    .listRowBackground(Theme.panel)
                Section {
                    if list.isEmpty {
                        Text(store.items.isEmpty ? "Scanned cards will appear here." : "No matches.").foregroundStyle(Theme.muted)
                    }
                    ForEach(list) { i in
                        Button { openItem = KeyBox(key: i.key) } label: { row(i) }
                            .buttonStyle(.plain)
                            .swipeActions {
                                Button("Delete", role: .destructive) { store.update { $0.deleteItem(i.key) } }
                            }
                    }
                }
                .listRowBackground(Theme.panel)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
            .navigationTitle("Inventory")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    sortMenu
                    moreMenu
                }
            }
            .refreshable { await refresh(force: true) }
            .overlay(alignment: .bottom) {
                if let busy {
                    HStack(spacing: 8) { ProgressView(); Text(busy).font(.subheadline) }
                        .padding(12).background(Theme.panel2, in: Capsule()).padding(.bottom, 20)
                }
            }
            .sheet(item: $openItem) { box in
                ItemDetailView(key: box.key)
                    .environmentObject(app).environmentObject(store)
                    .presentationDetents(Config.demo ? [.large] : [.medium, .large])
                    .preferredColorScheme(.dark)
            }
            .sheet(isPresented: $showTop) {
                TopTenView().environmentObject(app).environmentObject(store).preferredColorScheme(.dark)
            }
            .sheet(isPresented: $showMovers) {
                MoversView { key in
                    showMovers = false
                    openItem = KeyBox(key: key)
                }
                .environmentObject(store).preferredColorScheme(.dark)
            }
            .sheet(item: $share) { s in ActivityView(url: s.url).ignoresSafeArea() }
            .onChange(of: app.demoRoute) { _, r in
                switch r {
                case .item(let k): openItem = KeyBox(key: k)
                case .movers: showMovers = true
                case .close: openItem = nil; showMovers = false
                default: break
                }
            }
            .sheet(item: $importResult) { r in importResultView(r).preferredColorScheme(.dark) }
            .fileImporter(isPresented: $showImporter,
                          allowedContentTypes: importKind == .backup ? [.json] : [.commaSeparatedText, .plainText]) { res in
                picked(res)
            }
            .confirmationDialog(csvQuestion, isPresented: Binding(get: { pendingCsv != nil }, set: { if !$0 { pendingCsv = nil } }), titleVisibility: .visible) {
                Button("Import") { if let p = pendingCsv { Task { await runImport(p.rows) } } }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog(restoreQuestion, isPresented: Binding(get: { pendingRestore != nil }, set: { if !$0 { pendingRestore = nil } }),
                                titleVisibility: .visible) {
                if let b = pendingRestore {
                    Button("Replace the current inventory", role: .destructive) { restore(b, replace: true) }
                    Button("Merge into it") { restore(b, replace: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                let m = await app.daily.loadMeta()
                let days = m.flatMap { parseIso($0.date + "T00:00:00Z") }.map { Int(Date().timeIntervalSince($0) / 86400) }
                ckNote = m == nil ? "Card Kingdom prices and price history are unavailable right now."
                    : (days ?? 0) > 2 ? "Daily prices are from \(m!.date) (\(days!) days old)." : ""
                await refresh(force: false)
            }
        }
        .overlay { successLayer }
        .alert(failure?.title ?? "", isPresented: failureShown, presenting: failure) { _ in
            Button("OK", role: .cancel) {}
        } message: { f in
            Text(f.message)
        }
    }

    private var failureShown: Binding<Bool> {
        Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
    }

    @ViewBuilder
    private var successLayer: some View {
        if let success {
            SuccessHUD(text: success)
                .id(success)
                .transition(.scale(scale: 0.85).combined(with: .opacity))
                .task {
                    try? await Task.sleep(nanoseconds: 1_800_000_000)
                    withAnimation(.easeOut(duration: 0.25)) { self.success = nil }
                }
        }
    }

    struct KeyBox: Identifiable {
        let id = UUID()
        let key: String
    }

    // MARK: Summary

    private func summary(_ list: [InventoryItem]) -> some View {
        let sites = app.settings.priceSites
        let t = totals(list, sites: sites)
        let bl = buylistTotals(list)
        let cards = list.reduce(0) { $0 + qty($1) }
        // Movers and the 7-day change are TCGplayer numbers: shown only while TCGplayer is a price source.
        let tcg = sites.contains(.tcgplayer)
        let week = tcg ? valueChange(list, copies: { qty($0) }) : nil
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(cards)").font(.largeTitle.bold()).contentTransition(.numericText(value: Double(cards)))
                Text(cards == 1 ? "card" : "cards").foregroundStyle(Theme.muted)
                Spacer()
                if tcg && store.items.contains(where: { $0.tcg7 != nil }) {
                    Button("Movers ›") { showMovers = true }.font(.subheadline).buttonStyle(.borderless)
                }
                if !store.items.isEmpty { Button("Top 10 ›") { showTop = true }.font(.subheadline).buttonStyle(.borderless) }
            }
            HStack(alignment: .top, spacing: 14) {
                ForEach(t, id: \.site) { s in
                    VStack(alignment: .leading, spacing: 1) {
                        Text(formatMoney(s.value(status), s.currency)).font(.headline.monospacedDigit())
                        Text(s.site.name).font(.caption2).foregroundStyle(Theme.muted)
                    }
                }
                if bl.priced && sites.contains(.cardkingdom) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(formatMoney(bl.value(status), .USD)).font(.headline.monospacedDigit()).foregroundStyle(Theme.good)
                        Text("Card Kingdom buylist").font(.caption2).foregroundStyle(Theme.muted)
                    }
                }
            }
            // Collection value change over 7 days, on TCGplayer (copies priced then and now).
            if let week {
                HStack(spacing: 6) {
                    ChangeLabel(change: week.change, pct: week.pct, currency: .USD)
                    Text("TCGplayer · 7 days").font(.caption).foregroundStyle(Theme.muted)
                }
            }
            if !ckNote.isEmpty { Text(ckNote).font(.caption).foregroundStyle(Theme.ok) }
            if let e = store.lastRefreshError { Text("Price refresh failed: \(e)").font(.caption).foregroundStyle(Theme.bad) }
            backupReminder
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private var backupReminder: some View {
        let last = Prefs.lastBackup
        let days = last.map { Int(Date().timeIntervalSince($0) / 86400) } ?? Int.max
        if !store.items.isEmpty && days >= 7 {
            Button(last == nil ? "Not backed up yet — back up now" : "Last backup \(days) days ago — back up now") { backup() }
                .font(.caption.bold())
                .foregroundStyle(Theme.ok)
        }
    }

    private func row(_ i: InventoryItem) -> some View {
        // One headline price: TCGplayer, else Cardmarket, else Card Kingdom (enabled stores only). All are in the card sheet.
        let hp = i.headlinePrice(app.settings.priceSites)
        let price = hp.map { formatMoney($0.value, $0.currency) } ?? "—"
        let q = qty(i)
        return HStack(spacing: 10) {
            AsyncImage(url: i.image.flatMap(URL.init(string:))) { img in img.resizable().aspectRatio(contentMode: .fit) } placeholder: {
                RoundedRectangle(cornerRadius: 3).fill(Theme.panel2)
            }
            .frame(width: 36, height: 50)
            .clipShape(RoundedRectangle(cornerRadius: 3))
            VStack(alignment: .leading, spacing: 2) {
                Text(i.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                HStack(spacing: 4) {
                    Text("\(i.set.uppercased()) #\(i.number)")
                    if i.finish != .nonfoil { Text(i.finish.label).bold().foregroundStyle(Theme.foil) }
                    if i.condition != .NM { Text("· \(i.condition.rawValue)") }
                }
                .font(.caption)
                .foregroundStyle(Theme.muted)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(price).font(.subheadline.monospacedDigit())
                if q > 1 { Text("×\(q)").font(.caption).foregroundStyle(Theme.muted) }
            }
        }
        .contentShape(Rectangle())
    }

    // MARK: Menus

    private var sortMenu: some View {
        Menu {
            Picker("Sort", selection: $app.settings.inventorySort) {
                ForEach(SortKey.allCases, id: \.self) { Text($0.label).tag($0) }
            }
        } label: { Image(systemName: "arrow.up.arrow.down") }
            .accessibilityLabel("Sort")
    }

    /// One label per line: the section names the action, "…" when a picker or share sheet follows.
    private var moreMenu: some View {
        Menu {
            Section("Import") {
                Button("Import CSV…", systemImage: "square.and.arrow.down") { openImporter(.csv) }
            }
            // Short labels so every entry stays on one line; the section title says what they do.
            Section("Export CSV") {
                ForEach(CsvFormat.allCases, id: \.self) { f in
                    Button("\(f.name)…", systemImage: "square.and.arrow.up") {
                        shareText(collectionCsv(store.items, f), "cardfall-\(f.rawValue)-\(stamp).csv")
                    }
                }
                Button("For-sale list…", systemImage: "tag") { shareText(forSaleCsv(store.items, sites: app.settings.priceSites), "cardfall-for-sale-\(stamp).csv") }
            }
            Section("Prices · last: \(lastDay(lastPriceUpdate))") {
                Button("Refresh prices", systemImage: "arrow.clockwise") { Task { await refresh(force: true) } }
            }
            Section("Backup · last: \(lastDay(Prefs.lastBackup))") {
                Button("Back up…", systemImage: "externaldrive") { backup() }
                Button("Restore backup…", systemImage: "clock.arrow.circlepath") { openImporter(.backup) }
            }
        } label: { Image(systemName: "ellipsis.circle") }
            .accessibilityLabel("More")
    }

    private func openImporter(_ kind: ImportKind) {
        importKind = kind
        showImporter = true
    }

    /// The newest price update of any card in the inventory.
    private var lastPriceUpdate: Date? {
        store.items.compactMap { $0.pricesUpdatedAt.flatMap(parseIso) }.max()
    }

    /// "2026-12-06" or "never", as in the menu's section titles.
    private func lastDay(_ d: Date?) -> String {
        d.map { String(isoString($0).prefix(10)) } ?? "never"
    }

    private var stamp: String { String(isoNow().prefix(10)) }

    private func shareText(_ s: String, _ name: String) {
        if let url = Files.temp(name, Data(s.utf8)) { share = ShareItem(url: url) }
    }

    private func backup() {
        if let url = app.backupFile() { share = ShareItem(url: url) }
    }

    private func refresh(force: Bool) async {
        if force { busy = "Refreshing prices…" }
        let n = await store.refreshPrices(client: app.scryfall, daily: app.daily, force: force)
        busy = nil
        if force && store.lastRefreshError == nil { app.showToast("Updated \(n) cards") }
    }

    // MARK: Import / restore

    private func readFile(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        return try Data(contentsOf: url)
    }

    private func picked(_ res: Result<URL, Error>) {
        let backup = importKind == .backup
        switch res {
        case .success(let url):
            if backup { readBackup(url) } else { readCsv(url) }
        case .failure(let e):
            let title = backup ? "Restore failed" : "Import failed"
            fail(title, "The file could not be opened: " + e.localizedDescription)
        }
    }

    private func fail(_ title: String, _ message: String) {
        UINotificationFeedbackGenerator().notificationOccurred(.error)
        failure = Failure(title: title, message: message)
    }

    private func succeed(_ text: String) {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        withAnimation(.spring(duration: 0.35)) { success = text }
    }

    private static let csvHelp = "Cardfall reads collection CSV exports from Moxfield, Archidekt, ManaBox and Cardfall: one row per card, with a Name or Scryfall ID column."

    private func readCsv(_ url: URL) {
        let data: Data
        do { data = try readFile(url) } catch {
            return fail("Import failed", "\(url.lastPathComponent) could not be read: \(error.localizedDescription)")
        }
        switch pickedFileKind(data) {
        case .backup: return fail("Import failed", "\(url.lastPathComponent) is a Cardfall backup, not a CSV export. Use Restore backup… to bring it back.")
        case .json: return fail("Import failed", "\(url.lastPathComponent) is a JSON file, not a CSV export. \(Self.csvHelp)")
        default: break
        }
        do {
            let (rows, skipped) = try rowsFromCsv(String(decoding: data, as: UTF8.self))
            guard !rows.isEmpty else { throw CsvImportError(message: "No card rows found.") }
            pendingCsv = (rows, skipped, url.lastPathComponent)
        } catch {
            fail("Import failed", "\(error.localizedDescription) \(Self.csvHelp)")
        }
    }

    private var csvQuestion: String {
        guard let p = pendingCsv else { return "" }
        let cards = p.rows.reduce(0) { $0 + $1.qty }
        return "Import \(cards) cards (\(p.rows.count) rows) from \(p.name)?" + (p.skipped > 0 ? "\n\(p.skipped) empty rows will be skipped." : "")
    }

    private func runImport(_ rows: [ImportRow]) async {
        busy = "Looking up cards on Scryfall…"
        defer { busy = nil }
        do {
            let res = try await resolveImport(rows, client: app.scryfall, ck: app.daily) { done, total in
                Task { @MainActor in if total > 75 { busy = "Looking up cards… \(done)/\(total)" } }
            }
            store.update { inv in
                for r in res.resolved { inv.addImported(r.card, finish: r.finish, condition: r.condition, qty: r.qty, forSale: r.forSale, daily: r.daily) }
            }
            if res.copies == 0 {
                fail("Nothing imported", "None of the \(rows.count) rows matched a card on Scryfall. Check the set codes and collector numbers, or export the file again. \(Self.csvHelp)")
            } else if res.notFound.isEmpty {
                succeed("Imported \(res.copies) card\(res.copies == 1 ? "" : "s")")
            } else {
                // Some rows were not found: the sheet lists them.
                importResult = ImportResult(added: res.copies, entries: res.resolved.count, notFound: res.notFound)
            }
        } catch {
            fail("Import failed", "The cards could not be looked up on Scryfall: \(error.localizedDescription) Check the connection and try again.")
        }
    }

    private func importResultView(_ r: ImportResult) -> some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        Image(systemName: "exclamationmark.triangle.fill").font(.title2).foregroundStyle(Theme.ok)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Imported \(r.added) card\(r.added == 1 ? "" : "s")").font(.title3.bold())
                            Text("\(r.entries) entries added or merged; \(r.notFound.count) rows were skipped.").foregroundStyle(Theme.muted)
                        }
                    }
                }
                if !r.notFound.isEmpty {
                    Section("\(r.notFound.count) rows not found on Scryfall:") {
                        ForEach(Array(r.notFound.enumerated()), id: \.offset) { item in
                            let row = item.element
                            let where_ = row.set.map { s in " (\(s.uppercased())\(row.number.map { " #\($0)" } ?? ""))" } ?? ""
                            Text("Line \(row.line): \(row.qty)× \(row.name ?? row.scryfallId ?? "?")\(where_)").font(.caption)
                        }
                    }
                }
            }
            .toolbar { Button("Done") { importResult = nil } }
        }
    }

    private func readBackup(_ url: URL) {
        let data: Data
        do { data = try readFile(url) } catch {
            return fail("Restore failed", "\(url.lastPathComponent) could not be read: \(error.localizedDescription)")
        }
        if pickedFileKind(data) == .csv {
            return fail("Restore failed", "\(url.lastPathComponent) is a CSV file, not a Cardfall backup. Use Import CSV… for collection exports.")
        }
        do {
            let b = try parseBackup(data)
            if store.items.isEmpty {
                restore(b, replace: true)
            } else {
                pendingRestore = b
            }
        } catch {
            fail("Restore failed", "\(url.lastPathComponent): \(error.localizedDescription) Backups are made with Back up… (cardfall-backup-<date>.json).")
        }
    }

    private func restore(_ b: BackupFile, replace: Bool) {
        let n = app.restore(b, replace: replace)
        let inBackup = b.inventory.reduce(0) { $0 + $1.copies.count }
        succeed(inBackup == 0 ? "Settings restored\n(no cards in this backup)" : "Backup restored\n\(n) card\(n == 1 ? "" : "s") in the inventory")
    }

    private var restoreQuestion: String {
        guard let b = pendingRestore else { return "" }
        let n = b.inventory.reduce(0) { $0 + $1.copies.count }
        return "Backup from \(b.exportedAt.prefix(10)) with \(n) cards."
    }
}

// MARK: Item sheet

struct ItemDetailView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    /// Changes when the finish or condition changes (both are part of the item key).
    @State private var key: String
    @State private var confirmDelete = false

    init(key: String) {
        _key = State(initialValue: key)
    }

    /// Card Kingdom page of the open printing + finish (daily extract).
    @State private var ckLink: String?

    private func rekey(_ k: String) { key = k }

    /// Store page: exact when known (Scryfall links, the extract's Card Kingdom link), else a name search.
    private func link(_ item: InventoryItem, _ site: Site) -> URL? {
        let exact = site == .cardkingdom ? ckLink : item.links?[site]
        return URL(string: exact ?? storeSearchLink(site, item.name))
    }

    private func loadLinks(_ item: InventoryItem) async {
        ckLink = await app.daily.prices(item.scryfallId, item.finish).ckLink
        // Items added before the Go buttons have no store links yet: one Scryfall lookup fills them in.
        if item.links == nil, let card = try? await app.scryfall.cardsByIds([item.scryfallId]).first {
            store.update { $0.setLinks(card.id, StoreLinks(card)) }
        }
    }

    var body: some View {
        if let item = store.inventory[key] {
            content(item)
        } else {
            Color.clear.onAppear { dismiss() }
        }
    }

    private func content(_ item: InventoryItem) -> some View {
        let finishes: [Finish] = item.finish == .etched ? [.nonfoil, .foil, .etched] : [.nonfoil, .foil]
        return ScrollViewReader { proxy in ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 12) {
                    CardImage(url: item.image.flatMap(URL.init(string:)), foil: item.finish != .nonfoil, corner: 8).frame(width: 130)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(item.name).font(.title3.bold())
                        Text("\(item.setName) · #\(item.number)").font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(app.settings.priceSites, id: \.self) { s in
                        PriceLine(site: s, value: item.prices[s], url: link(item, s))
                    }
                    if let b = item.ckBuylist, app.settings.priceSites.contains(.cardkingdom) {
                        Text("Card Kingdom buys at \(formatMoney(b, .USD))").font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                Picker("Finish", selection: Binding(get: { item.finish }, set: { f in
                    var k = item.key
                    store.update { k = $0.setFinish(item.key, f) }
                    rekey(k)
                    Task { await store.refreshPrices(client: app.scryfall, daily: app.daily, force: true) }
                })) {
                    ForEach(finishes, id: \.self) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                Picker("Condition", selection: Binding(get: { item.condition }, set: { c in
                    var k = item.key
                    store.update { k = $0.setCondition(item.key, c) }
                    rekey(k)
                })) {
                    ForEach(Condition.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                Text(item.copies.count == 1 ? "1 copy" : "\(item.copies.count) copies").font(.caption.bold()).foregroundStyle(Theme.muted)
                ForEach(item.copies) { c in copyRow(item, c) }
                HStack {
                    Button("Delete", role: .destructive) { confirmDelete = true }
                    Spacer()
                    Button("+ Add copy") { store.update { $0.addCopyLike(item.key) } }.buttonStyle(PillButtonStyle())
                }
                PriceHistoryView(scryfallId: item.scryfallId, finish: item.finish).id("history")
            }
            .padding(16)
        }
        .onChange(of: app.demoRoute) { _, r in
            if r == .itemHistory { withAnimation { proxy.scrollTo("history", anchor: .bottom) } }
        }
        }
        .background(Theme.bg)
        .task(id: "\(item.scryfallId)|\(item.finish.rawValue)") { await loadLinks(item) }
        .confirmationDialog("Delete all copies of \(item.name)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                store.update { $0.deleteItem(item.key) }
                dismiss()
            }
        }
    }

    private func copyRow(_ item: InventoryItem, _ c: Copy) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Picker("Status", selection: Binding(get: { c.status }, set: { s in store.update { $0.updateCopy(item.key, c.id) { $0.status = s } } })) {
                    ForEach(CopyStatus.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                Button { store.update { $0.removeCopy(item.key, c.id) } } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }
                    .accessibilityLabel("Remove this copy")
            }
            if c.status == .sale {
                HStack {
                    TextField("Asking price", value: Binding(get: { c.askPrice }, set: { v in
                        store.update { $0.updateCopy(item.key, c.id) { $0.askPrice = v; $0.askCurrency = $0.askCurrency ?? .EUR } }
                    }), format: .number.precision(.fractionLength(0...2)))
                        .keyboardType(.decimalPad)
                        .padding(8)
                        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 8))
                    Picker("Currency", selection: Binding(get: { c.askCurrency ?? .EUR }, set: { cur in
                        store.update { $0.updateCopy(item.key, c.id) { $0.askCurrency = cur } }
                    })) {
                        ForEach(Currency.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 120)
                }
            }
        }
        .padding(10)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
    }
}

// MARK: Top 10

struct TopTenView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    @State private var picked: Site = .tcgplayer

    /// The picked store, or the first enabled one when it is not a price source.
    private var site: Site {
        let sites = app.settings.priceSites
        return sites.contains(picked) ? picked : sites[0]
    }

    var body: some View {
        NavigationStack {
            let t = totals(store.items, sites: [site]).first
            List {
                Picker("Site", selection: Binding(get: { site }, set: { picked = $0 })) {
                    ForEach(app.settings.priceSites, id: \.self) { Text($0.name).tag($0) }
                }
                .pickerStyle(.segmented)
                if let t, !t.top.isEmpty {
                    ForEach(Array(t.top.enumerated()), id: \.offset) { item in
                        let n = item.offset, e = item.element
                        HStack(spacing: 10) {
                            Text("\(n + 1)").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted).frame(width: 18)
                            AsyncImage(url: e.item.image.flatMap(URL.init(string:))) { $0.resizable().aspectRatio(contentMode: .fit) } placeholder: { Theme.panel2 }
                                .frame(width: 36, height: 50).clipShape(RoundedRectangle(cornerRadius: 3))
                            VStack(alignment: .leading) {
                                Text(e.item.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text("\(e.item.set.uppercased()) #\(e.item.number)" + (e.item.finish != .nonfoil ? " · \(e.item.finish.label)" : ""))
                                    .font(.caption).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            VStack(alignment: .trailing) {
                                Text(formatMoney(e.price, t.currency)).font(.subheadline.monospacedDigit())
                                if e.item.copies.count > 1 { Text("×\(e.item.copies.count)").font(.caption).foregroundStyle(Theme.muted) }
                            }
                        }
                    }
                } else {
                    Text("No \(site.name) prices yet.").foregroundStyle(Theme.muted)
                }
            }
            .navigationTitle("Most valuable")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button { dismiss() } label: { Image(systemName: "xmark") } }
        }
    }
}

// MARK: Price history

/// One store at a time (one currency, one axis): headline price + change over the range, a line chart with a
/// touch-and-drag readout, 7/30/90-day ranges, low and high.
struct PriceHistoryView: View {
    @EnvironmentObject var app: AppModel
    let scryfallId: String
    let finish: Finish

    @AppStorage("historySite") private var siteRaw = Site.tcgplayer.rawValue
    @AppStorage("historyRange") private var range = 30
    @State private var history: PriceHistory??
    @State private var selected: Date?

    /// The saved store, or the first enabled one when it is not a price source (Settings → Price sources).
    private var site: Site {
        let sites = app.settings.priceSites
        let s = Site(rawValue: siteRaw) ?? .tcgplayer
        return sites.contains(s) ? s : sites[0]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Price history").font(.caption.bold()).foregroundStyle(Theme.muted)
            switch history {
            case .none:
                Text("Loading price history…").font(.caption).foregroundStyle(Theme.muted)
            case .some(.none):
                Text("No price history for this printing yet.").font(.caption).foregroundStyle(Theme.muted)
            case .some(.some(let h)):
                Picker("Store", selection: Binding(get: { site.rawValue }, set: { siteRaw = $0 })) {
                    ForEach(app.settings.priceSites, id: \.self) { Text($0.name).tag($0.rawValue) }
                }
                .pickerStyle(.segmented)
                if let w = HistoryWindow(h, site: site, days: range) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(formatMoney(w.last, site.currency)).font(.title.bold().monospacedDigit())
                        ChangeLabel(change: w.change, pct: w.pct, currency: site.currency)
                    }
                    Text("last \(range) days").font(.caption).foregroundStyle(Theme.muted)
                    chart(w)
                    Text("low \(formatMoney(w.low, site.currency)) · high \(formatMoney(w.high, site.currency))")
                        .font(.caption).foregroundStyle(Theme.muted)
                } else {
                    Text("No \(site.name) prices in the last \(range) days.").font(.caption).foregroundStyle(Theme.muted)
                }
                Picker("Range", selection: $range) {
                    ForEach([7, 30, 90], id: \.self) { Text("\($0) days").tag($0) }
                }
                .pickerStyle(.segmented)
            }
        }
        .padding(12)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 12))
        .task(id: "\(scryfallId)|\(finish.rawValue)") {
            history = nil
            let h = await app.daily.history(scryfallId, finish)
            // Start on a store that has prices.
            if let h, h.series[site] == nil, let s = app.settings.priceSites.first(where: { h.series[$0] != nil }) { siteRaw = s.rawValue }
            history = .some(h)
        }
    }

    private struct Point: Identifiable {
        let date: Date
        let value: Double
        var id: Date { date }
    }

    private static let dayFormat: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func chart(_ w: HistoryWindow) -> some View {
        // Days at noon UTC, so they show as the same calendar day in every time zone people live in.
        let start = (Self.dayFormat.date(from: w.from) ?? Date()).addingTimeInterval(12 * 3600)
        let points = w.values.enumerated().compactMap { i, v in v.map { Point(date: start.addingTimeInterval(Double(i) * 86_400), value: $0) } }
        let pad = max((w.high - w.low) * 0.12, w.high * 0.02, 0.01)
        let lo = max(0, w.low - pad), hi = w.high + pad
        let sel = selected.flatMap { d in points.min { abs($0.date.timeIntervalSince(d)) < abs($1.date.timeIntervalSince(d)) } }
        let end = start.addingTimeInterval(Double(max(w.values.count - 1, 0)) * 86_400)
        return Chart {
            ForEach(points) { p in
                AreaMark(x: .value("Day", p.date), yStart: .value("Low", lo), yEnd: .value("Price", p.value))
                    .foregroundStyle(Theme.accent.opacity(0.1))
                LineMark(x: .value("Day", p.date), y: .value("Price", p.value))
                    .foregroundStyle(Theme.accent)
                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
            }
            if let last = points.last, sel == nil {
                PointMark(x: .value("Day", last.date), y: .value("Price", last.value)).foregroundStyle(Theme.accent).symbolSize(40)
            }
            if let sel {
                RuleMark(x: .value("Day", sel.date))
                    .foregroundStyle(Theme.muted)
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .annotation(position: .top, spacing: 2, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        VStack(spacing: 1) {
                            Text(formatMoney(sel.value, site.currency)).font(.caption.bold().monospacedDigit())
                            Text(sel.date, format: .dateTime.month(.abbreviated).day()).font(.caption2).foregroundStyle(Theme.muted)
                        }
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 6))
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.line))
                    }
                PointMark(x: .value("Day", sel.date), y: .value("Price", sel.value)).foregroundStyle(Theme.accent).symbolSize(60)
            }
        }
        .chartYScale(domain: lo...hi)
        .chartXScale(domain: start...max(end, start.addingTimeInterval(1)))
        .chartXSelection(value: $selected)
        .chartXAxis {
            AxisMarks(preset: .aligned, values: [start, start.addingTimeInterval(end.timeIntervalSince(start) / 2), end]) { _ in
                AxisValueLabel(format: .dateTime.month(.abbreviated).day()).foregroundStyle(Theme.muted)
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { _ in
                AxisGridLine().foregroundStyle(Theme.line)
                AxisValueLabel().foregroundStyle(Theme.muted)
            }
        }
        .frame(height: 170)
    }
}

// MARK: Movers

/// Biggest TCGplayer price changes of the last 7 days, by money (per copy).
struct MoversView: View {
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    @State private var up = true
    let open: (String) -> Void

    var body: some View {
        NavigationStack {
            let list = movers(store.items, up: up)
            List {
                Picker("Direction", selection: $up) {
                    Text("Up").tag(true)
                    Text("Down").tag(false)
                }
                .pickerStyle(.segmented)
                if list.isEmpty {
                    Text(up ? "Nothing went up this week." : "Nothing went down this week.").foregroundStyle(Theme.muted)
                }
                ForEach(Array(list.enumerated()), id: \.offset) { n, m in
                    Button { open(m.item.key) } label: {
                        HStack(spacing: 10) {
                            Text("\(n + 1)").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted).frame(width: 18)
                            AsyncImage(url: m.item.image.flatMap(URL.init(string:))) { $0.resizable().aspectRatio(contentMode: .fit) } placeholder: { Theme.panel2 }
                                .frame(width: 36, height: 50).clipShape(RoundedRectangle(cornerRadius: 3))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.item.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text("\(m.item.set.uppercased()) #\(m.item.number) · \(formatMoney(m.price, .USD))"
                                     + (m.item.finish != .nonfoil ? " · \(m.item.finish.label)" : ""))
                                    .font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
                            }
                            Spacer()
                            ChangeLabel(change: m.change, pct: m.pct, currency: .USD, stacked: true)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .navigationTitle("Movers")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text("Movers").font(.headline)
                        Text("TCGplayer · 7 days").font(.caption2).foregroundStyle(Theme.muted)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { Button { dismiss() } label: { Image(systemName: "xmark") } }
            }
        }
    }
}
