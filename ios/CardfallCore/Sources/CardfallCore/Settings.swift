import Foundation

public enum Sensitivity: String, Codable, CaseIterable, Sendable { case low, medium, high }

/// Which lens the drop stand uses. `auto` lets iOS switch to the ultra-wide for close focus (macro).
public enum LensChoice: String, Codable, CaseIterable, Sendable {
    case auto, wide, ultraWide

    public var label: String {
        switch self {
        case .auto: return "Auto (macro)"
        case .wide: return "Wide"
        case .ultraWide: return "Ultra wide"
        }
    }
}

/// App settings. The keys shared with the web app have the same names, so a web backup's settings apply.
/// Card drop: phone in the drop stand, cards captured as they land. Free scan: tap a card on screen to read it.
/// Raw values match the web app's settings, so backups carry the choice across.
public enum ScanMode: String, Codable, CaseIterable, Sendable {
    case drop, free

    public var label: String {
        switch self {
        case .drop: return "Card drop"
        case .free: return "Free scan"
        }
    }

    public var help: String {
        switch self {
        case .drop: return "The phone sits in the drop stand: cards are captured automatically as they land in the calibrated zone."
        case .free: return "Hold the phone over a card and tap it on the screen: the card is found and read. No calibration needed."
        }
    }
}

public struct Settings: Codable, Equatable, Sendable {
    public var scanMode: ScanMode = .drop
    /// Video height in landscape terms (1080 or 2160).
    public var resolution: Int = 2160
    public var sensitivity: Sensitivity = .medium
    /// The frame must be still this long after motion before a capture.
    public var stableMs: Int = 300
    /// Review window length.
    public var reviewMs: Int = 1500
    /// Show OCR crops / raw text in the review (only while `advanced` is on).
    public var showDebug: Bool = true
    /// Shows the advanced tools: scan log, tuning settings, debug info, calibration details.
    public var advanced: Bool = false
    public var defaultStatus: CopyStatus = .keep
    public var defaultCondition: Condition = .NM
    /// Off = every scan is non-foil (unless the printing only exists as foil).
    public var detectFoil: Bool = true
    public var sound: Bool = true
    /// 0–1
    public var volume: Double = 0.8
    /// Stores whose prices are shown, counted in totals and used for the price sound. Read through `priceSites`.
    public var sites: [Site] = Site.allCases
    // iOS only
    public var lens: LensChoice = .auto
    /// Locks focus and exposure once calibrated (the stand never moves; avoids hunting on every drop).
    public var lockFocus: Bool = true
    public var haptics: Bool = true
    /// Torch brightness (0.05–1) when it is turned on.
    public var torchLevel: Double = 1
    public var inventorySort: SortKey = .addedDesc

    public init() {}

    /// The enabled price stores in display order; all of them if the setting is empty.
    public var priceSites: [Site] {
        let on = Site.allCases.filter { sites.contains($0) }
        return on.isEmpty ? Site.allCases : on
    }

    enum CodingKeys: String, CodingKey {
        case scanMode, resolution, sensitivity, stableMs, reviewMs, showDebug, advanced, defaultStatus, defaultCondition, detectFoil, sound, volume, sites
        case lens, lockFocus, haptics, torchLevel, inventorySort
    }

    /// Every key is optional: missing or unknown values keep the default.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func v<T: Decodable>(_ k: CodingKeys, _ d: T) -> T { ((try? c.decodeIfPresent(T.self, forKey: k)) ?? nil) ?? d }
        let d = Settings()
        scanMode = v(.scanMode, d.scanMode)
        resolution = v(.resolution, d.resolution) >= 2160 ? 2160 : 1080
        sensitivity = v(.sensitivity, d.sensitivity)
        stableMs = v(.stableMs, d.stableMs)
        reviewMs = v(.reviewMs, d.reviewMs)
        showDebug = v(.showDebug, d.showDebug)
        advanced = v(.advanced, d.advanced)
        defaultStatus = v(.defaultStatus, d.defaultStatus)
        defaultCondition = v(.defaultCondition, d.defaultCondition)
        detectFoil = v(.detectFoil, d.detectFoil)
        sound = v(.sound, d.sound)
        volume = v(.volume, d.volume)
        sites = v(.sites, d.sites)
        lens = v(.lens, d.lens)
        lockFocus = v(.lockFocus, d.lockFocus)
        haptics = v(.haptics, d.haptics)
        torchLevel = min(1, max(0.05, v(.torchLevel, d.torchLevel)))
        inventorySort = v(.inventorySort, d.inventorySort)
    }
}

/// Default read regions on an M15+ frame card (63×88 mm), in normalised card coordinates.
/// Collector info: two lines in the bottom-left border ("0123 R" / "SET • EN ✎ Artist").
public let DEFAULT_COLLECTOR_ROI = CardRect(u0: 0.035, v0: 0.912, u1: 0.5, v1: 0.985)
public let DEFAULT_TITLE_ROI = CardRect(u0: 0.07, v0: 0.045, u1: 0.74, v1: 0.105)

/// Drop-stand calibration. Corners TL, TR, BR, BL (title side = top) normalised to the camera's
/// (unrotated, landscape) frame, so they survive resolution changes of the same aspect ratio.
public struct Calibration: Codable, Equatable, Sendable {
    public var version = 1
    /// "ios": a web calibration (another camera) is never applied here.
    public var platform: String? = "ios"
    public var corners: [Point]
    public var videoW: Int
    public var videoH: Int
    public var zoom: Double?
    public var lens: LensChoice?
    /// Focus lens position (0–1) locked after calibration, reapplied when the camera starts.
    public var lensPosition: Double?
    public var collectorRoi: CardRect
    public var titleRoi: CardRect
    public var savedAt: String

    public init(corners: [Point], videoW: Int, videoH: Int, zoom: Double? = nil, lens: LensChoice? = nil,
                collectorRoi: CardRect = DEFAULT_COLLECTOR_ROI, titleRoi: CardRect = DEFAULT_TITLE_ROI, savedAt: String = isoNow()) {
        self.corners = corners
        self.videoW = videoW
        self.videoH = videoH
        self.zoom = zoom
        self.lens = lens
        self.collectorRoi = collectorRoi
        self.titleRoi = titleRoi
        self.savedAt = savedAt
    }

    /// Corners in pixels for a frame size.
    public func cornersPx(_ w: Int, _ h: Int) -> Quad {
        corners.map { Point(x: $0.x * Double(w), y: $0.y * Double(h)) }
    }

    public func aspectMismatch(_ w: Int, _ h: Int) -> Bool {
        abs(Double(videoW) / Double(videoH) - Double(w) / Double(h)) > 0.02
    }
}
