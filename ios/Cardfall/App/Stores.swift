import CardfallCore
import Foundation

/// JSON files in Application Support (excluded from nothing: they are part of the device backup too).
enum Files {
    static var dir: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Cardfall", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    static let ioQueue = DispatchQueue(label: "cardfall.files", qos: .utility)

    static func load<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
        guard let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    /// Atomic write on a background queue.
    static func save<T: Encodable>(_ value: T, _ name: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        let url = dir.appendingPathComponent(name)
        ioQueue.async { try? data.write(to: url, options: .atomic) }
    }

    /// A temporary file to share (exports, backups).
    static func temp(_ name: String, _ data: Data) -> URL? {
        let d = FileManager.default.temporaryDirectory.appendingPathComponent("share", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        let url = d.appendingPathComponent(name)
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}

/// Settings + calibration in UserDefaults.
enum Prefs {
    private static let settingsKey = "cardfall.settings.v1"
    private static let calibrationKey = "cardfall.calibration.v1"
    static let lastBackupKey = "cardfall.lastBackup"

    static func loadSettings() -> Settings {
        UserDefaults.standard.data(forKey: settingsKey).flatMap { try? JSONDecoder().decode(Settings.self, from: $0) } ?? Settings()
    }

    static func save(_ s: Settings) {
        UserDefaults.standard.set(try? JSONEncoder().encode(s), forKey: settingsKey)
    }

    static func loadCalibration() -> Calibration? {
        UserDefaults.standard.data(forKey: calibrationKey).flatMap { try? JSONDecoder().decode(Calibration.self, from: $0) }
    }

    static func save(_ c: Calibration?) {
        if let c { UserDefaults.standard.set(try? JSONEncoder().encode(c), forKey: calibrationKey) } else { UserDefaults.standard.removeObject(forKey: calibrationKey) }
    }

    static var lastBackup: Date? {
        get { UserDefaults.standard.object(forKey: lastBackupKey) as? Date }
        set { UserDefaults.standard.set(newValue, forKey: lastBackupKey) }
    }
}

/// The inventory, persisted as JSON (same item shape as the web app's backup).
@MainActor
final class InventoryStore: ObservableObject {
    @Published private(set) var inventory = Inventory()
    @Published var refreshing = false
    @Published var lastRefreshError: String?
    private static let file = "inventory.json"

    init() {
        inventory = Inventory(Files.load([InventoryItem].self, Self.file) ?? [])
    }

    var items: [InventoryItem] { inventory.items }

    /// Every change goes through here and is saved.
    func update(_ change: (inout Inventory) -> Void) {
        var inv = inventory
        change(&inv)
        inventory = inv
        Files.save(inv.items, Self.file)
    }

    /// Refreshes prices older than a day (or all with `force`). Returns the number of printings updated.
    @discardableResult
    func refreshPrices(client: ScryfallClient, daily: DailyPrices, force: Bool = false) async -> Int {
        guard !refreshing else { return 0 }
        let ids = inventory.staleIds(force: force)
        guard !ids.isEmpty else { return 0 }
        refreshing = true
        defer { refreshing = false }
        do {
            let inv0 = inventory
            let updates = try await fetchPriceUpdates(ids, client: client, daily: daily) { inv0.needsScryfall($0, inExtract: $1) }
            update { inv in
                for u in updates {
                    inv.updatePrices(u.id, releasedAt: u.card?.releasedAt, links: u.card.map(StoreLinks.init)) { u.prices($0) }
                }
            }
            lastRefreshError = nil
            return updates.count
        } catch {
            lastRefreshError = error.localizedDescription
            return 0
        }
    }
}

/// Scan log (last 300 captures with crops), persisted so a restart does not lose a test run.
@MainActor
final class ScanLogStore: ObservableObject {
    @Published private(set) var entries: [ScanEntry] = []
    private static let file = "scanlog.json"
    private static let max = 300

    init() {
        entries = Files.load([ScanEntry].self, Self.file) ?? []
    }

    private func persist() {
        if entries.count > Self.max { entries = Array(entries.suffix(Self.max)) }
        Files.save(entries, Self.file)
    }

    func add(_ e: ScanEntry) {
        entries.append(e)
        persist()
    }

    func update(_ id: String, _ change: (inout ScanEntry) -> Void) {
        guard let i = entries.firstIndex(where: { $0.id == id }) else { return }
        change(&entries[i])
        persist()
    }

    func remove(_ id: String) {
        entries.removeAll { $0.id == id }
        persist()
    }

    func clear() {
        entries = []
        persist()
    }
}
