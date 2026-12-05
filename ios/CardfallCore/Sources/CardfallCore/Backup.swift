import Foundation

// Backup / restore of everything that lives only on this device: inventory, settings, calibration.
// Same file format as the web app (app "cardfall", kind "backup", version 1), so a web backup restores
// here and the other way round. Port of src/backup.ts.

public struct BackupFile: Codable, Sendable {
    public var app = "cardfall"
    public var kind = "backup"
    public var version = 1
    public var exportedAt: String
    public var inventory: [InventoryItem]
    public var settings: Settings?
    public var calibration: Calibration?

    public init(inventory: [InventoryItem], settings: Settings?, calibration: Calibration?, exportedAt: String = isoNow()) {
        self.inventory = inventory
        self.settings = settings
        self.calibration = calibration
        self.exportedAt = exportedAt
    }

    enum CodingKeys: String, CodingKey { case app, kind, version, exportedAt, inventory, settings, calibration }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        app = try c.decodeIfPresent(String.self, forKey: .app) ?? ""
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? ""
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 0
        exportedAt = try c.decodeIfPresent(String.self, forKey: .exportedAt) ?? ""
        inventory = try c.decode([InventoryItem].self, forKey: .inventory)
        settings = try? c.decodeIfPresent(Settings.self, forKey: .settings)
        // A web calibration has another shape / another camera: ignored.
        let cal = try? c.decodeIfPresent(Calibration.self, forKey: .calibration)
        calibration = cal?.platform == "ios" ? cal : nil
    }
}

public struct BackupError: Error, LocalizedError {
    public let message: String
    public var errorDescription: String? { message }
}

public func encodeBackup(_ b: BackupFile) throws -> Data {
    let e = JSONEncoder()
    e.outputFormatting = [.sortedKeys]
    return try e.encode(b)
}

/// Validates and decodes a backup file. Throws a readable error when it is not one.
public func parseBackup(_ data: Data) throws -> BackupFile {
    struct Header: Decodable {
        let app: String?
        let kind: String?
        let version: Int?
    }
    guard let h = try? JSONDecoder().decode(Header.self, from: data), h.app == "cardfall", h.kind == "backup" else {
        throw BackupError(message: "Not a Cardfall backup file.")
    }
    guard h.version == 1 else { throw BackupError(message: "Unsupported backup version \(h.version.map(String.init) ?? "?").") }
    do {
        return try JSONDecoder().decode(BackupFile.self, from: data)
    } catch {
        throw BackupError(message: "Backup contains invalid entries.")
    }
}

/// Settings after a restore: taken over from the backup, except the device-specific camera choices.
public func restoredSettings(current: Settings, backup: Settings?) -> Settings {
    guard var s = backup else { return current }
    s.resolution = current.resolution
    s.lens = current.lens
    s.lockFocus = current.lockFocus
    return s
}
