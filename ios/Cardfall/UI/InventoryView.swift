import CardfallCore
import SwiftUI
import UniformTypeIdentifiers

/// The inventory: search, status tabs, sort, per-site totals, Top 10, card sheet, CSV export/import and backups.
struct InventoryView: View {
    @EnvironmentObject var app: AppModel
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss

    enum Tab: Hashable { case all, status(CopyStatus) }

    @State private var text = ""
    @State private var tab: Tab = .all
    @State private var openItem: KeyBox?
    @State private var share: ShareItem?
    @State private var importing: ImportKind?
    @State private var showTop = false
    @State private var ckNote = ""
    @State private var pendingCsv: (rows: [ImportRow], skipped: Int, name: String)?
    @State private var pendingRestore: BackupFile?
    @State private var importResult: ImportResult?
    @State private var busy: String?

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

    private var status: CopyStatus? {
        if case .status(let s) = tab { return s }
        return nil
    }

    private var list: [InventoryItem] {
        sortItems(store.items.filter { matches($0, InventoryFilter(text: text.isEmpty ? nil : text, status: status)) }, app.settings.inventorySort)
    }

    private func qty(_ i: InventoryItem) -> Int { status.map { i.statusCount($0) } ?? i.copies.count }

    var body: some View {
        NavigationStack {
            let list = list
            List {
                Section { summary(list) }
                    .listRowBackground(Theme.panel)
                Section {
                    tabs.listRowInsets(EdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8))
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
                    .presentationDetents([.medium, .large])
                    .preferredColorScheme(.dark)
            }
            .sheet(isPresented: $showTop) {
                TopTenView().environmentObject(store).preferredColorScheme(.dark)
            }
            .sheet(item: $share) { s in ActivityView(url: s.url).ignoresSafeArea() }
            .sheet(item: $importResult) { r in importResultView(r).preferredColorScheme(.dark) }
            .fileImporter(isPresented: Binding(get: { importing != nil }, set: { if !$0 { importing = nil } }),
                          allowedContentTypes: importing == .backup ? [.json] : [.commaSeparatedText, .plainText]) { res in
                let kind = importing
                importing = nil
                guard case .success(let url) = res else { return }
                kind == .backup ? readBackup(url) : readCsv(url)
            }
            .confirmationDialog(csvQuestion, isPresented: Binding(get: { pendingCsv != nil }, set: { if !$0 { pendingCsv = nil } }), titleVisibility: .visible) {
                Button("Import") { if let p = pendingCsv { Task { await runImport(p.rows) } } }
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog(restoreQuestion, isPresented: Binding(get: { pendingRestore != nil }, set: { if !$0 { pendingRestore = nil } }),
                                titleVisibility: .visible) {
                if let b = pendingRestore {
                    Button("Replace the current inventory", role: .destructive) { app.restore(b, replace: true) }
                    Button("Merge into it") { app.restore(b, replace: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task {
                let m = await app.ck.loadMeta()
                let days = m.flatMap { parseIso($0.date + "T00:00:00Z") }.map { Int(Date().timeIntervalSince($0) / 86400) }
                ckNote = m == nil ? "Card Kingdom prices are unavailable right now." : (days ?? 0) > 2 ? "Card Kingdom prices are from \(m!.date) (\(days!) days old)." : ""
                await refresh(force: false)
            }
        }
    }

    struct KeyBox: Identifiable {
        let id = UUID()
        let key: String
    }

    // MARK: Summary

    private func summary(_ list: [InventoryItem]) -> some View {
        let t = totals(list)
        let bl = buylistTotals(list)
        let cards = list.reduce(0) { $0 + qty($1) }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(cards)").font(.largeTitle.bold()).contentTransition(.numericText(value: Double(cards)))
                Text(cards == 1 ? "card" : "cards").foregroundStyle(Theme.muted)
                Spacer()
                if !store.items.isEmpty { Button("Top 10 ›") { showTop = true }.font(.subheadline) }
            }
            HStack(alignment: .top, spacing: 14) {
                ForEach(t, id: \.site) { s in
                    VStack(alignment: .leading, spacing: 1) {
                        Text(formatMoney(s.value(status), s.currency)).font(.headline.monospacedDigit())
                        Text(s.site.name).font(.caption2).foregroundStyle(Theme.muted)
                    }
                }
                if bl.priced {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(formatMoney(bl.value(status), .USD)).font(.headline.monospacedDigit()).foregroundStyle(Theme.good)
                        Text("CK buylist").font(.caption2).foregroundStyle(Theme.muted)
                    }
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

    private var tabs: some View {
        let items = store.items
        let count = { (s: CopyStatus?) -> Int in items.reduce(0) { acc, i in acc + (s.map { i.statusCount($0) } ?? i.copies.count) } }
        return Picker("Status", selection: $tab) {
            Text("All \(count(nil))").tag(Tab.all)
            ForEach(CopyStatus.allCases, id: \.self) { s in Text("\(s.label) \(count(s))").tag(Tab.status(s)) }
        }
        .pickerStyle(.segmented)
    }

    private func row(_ i: InventoryItem) -> some View {
        // One headline price: TCGplayer, else Cardmarket. All three are in the card sheet.
        let price = i.prices.tcgplayer != nil ? formatMoney(i.prices.tcgplayer, .USD) : formatMoney(i.prices.cardmarket, .EUR)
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

    private var moreMenu: some View {
        Menu {
            Section("Export collection (CSV)") {
                ForEach(CsvFormat.allCases, id: \.self) { f in
                    Button(f.name) { shareText(collectionCsv(store.items, f), "cardfall-\(f.rawValue)-\(stamp).csv") }
                }
                Button("Import collection CSV…") { importing = .csv }
            }
            Section("For sale") {
                Button("Export for-sale list (CSV)") { shareText(forSaleCsv(store.items), "cardfall-for-sale-\(stamp).csv") }
            }
            Section("Prices") {
                Button("Refresh prices now") { Task { await refresh(force: true) } }
            }
            Section("Backup · last: \(Prefs.lastBackup.map { String(isoString($0).prefix(10)) } ?? "never")") {
                Button("Back up…") { backup() }
                Button("Restore…") { importing = .backup }
            }
        } label: { Image(systemName: "ellipsis.circle") }
            .accessibilityLabel("More")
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
        let n = await store.refreshPrices(client: app.scryfall, ck: app.ck, force: force)
        busy = nil
        if force && store.lastRefreshError == nil { app.showToast("Updated \(n) cards") }
    }

    // MARK: Import / restore

    private func readFile(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        return try Data(contentsOf: url)
    }

    private func readCsv(_ url: URL) {
        do {
            let text = String(decoding: try readFile(url), as: UTF8.self)
            let (rows, skipped) = try rowsFromCsv(text)
            guard !rows.isEmpty else { throw CsvImportError(message: "No card rows found.") }
            pendingCsv = (rows, skipped, url.lastPathComponent)
        } catch {
            app.showToast("Import failed: \(error.localizedDescription)")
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
            let res = try await resolveImport(rows, client: app.scryfall, ck: app.ck) { done, total in
                Task { @MainActor in if total > 75 { busy = "Looking up cards… \(done)/\(total)" } }
            }
            store.update { inv in
                for r in res.resolved { inv.addImported(r.card, finish: r.finish, condition: r.condition, qty: r.qty, forSale: r.forSale, ck: r.ck) }
            }
            importResult = ImportResult(added: res.copies, entries: res.resolved.count, notFound: res.notFound)
        } catch {
            app.showToast("Import failed: \(error.localizedDescription)")
        }
    }

    private func importResultView(_ r: ImportResult) -> some View {
        NavigationStack {
            List {
                Section {
                    Text("Imported \(r.added) card\(r.added == 1 ? "" : "s")").font(.title3.bold())
                    Text("\(r.entries) entries added or merged.").foregroundStyle(Theme.muted)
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
        do {
            let b = try parseBackup(readFile(url))
            if store.items.isEmpty {
                app.restore(b, replace: true)
            } else {
                pendingRestore = b
            }
        } catch {
            app.showToast("Restore failed: \(error.localizedDescription)")
        }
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

    private func rekey(_ k: String) { key = k }

    var body: some View {
        if let item = store.inventory[key] {
            content(item)
        } else {
            Color.clear.onAppear { dismiss() }
        }
    }

    private func content(_ item: InventoryItem) -> some View {
        let finishes: [Finish] = item.finish == .etched ? [.nonfoil, .foil, .etched] : [.nonfoil, .foil]
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 12) {
                    CardImage(url: item.image.flatMap(URL.init(string:)), foil: item.finish != .nonfoil, corner: 8).frame(width: 130)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(item.name).font(.title3.bold())
                        Text("\(item.setName) · #\(item.number)").font(.caption).foregroundStyle(Theme.muted)
                        ForEach(Site.allCases, id: \.self) { s in
                            HStack {
                                Text(s.name).font(.caption).foregroundStyle(Theme.muted).frame(width: 92, alignment: .leading)
                                Text(formatMoney(item.prices[s], s.currency)).font(.subheadline.bold().monospacedDigit())
                                if s == .cardkingdom, let b = item.ckBuylist {
                                    Text("buys \(formatMoney(b, .USD))").font(.caption).foregroundStyle(Theme.good)
                                }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                }
                Picker("Finish", selection: Binding(get: { item.finish }, set: { f in
                    var k = item.key
                    store.update { k = $0.setFinish(item.key, f) }
                    rekey(k)
                    Task { await store.refreshPrices(client: app.scryfall, ck: app.ck, force: true) }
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
            }
            .padding(16)
        }
        .background(Theme.bg)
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
    @EnvironmentObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    @State private var site: Site = .tcgplayer

    var body: some View {
        NavigationStack {
            let t = totals(store.items).first { $0.site == site }
            List {
                Picker("Site", selection: $site) {
                    ForEach(Site.allCases, id: \.self) { Text($0.name).tag($0) }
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
