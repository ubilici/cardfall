import AVFoundation
import CardfallCore
import CardfallVision
import SwiftUI
import UIKit

/// App state and the scan pipeline: camera → frame processor (motion, capture) → Vision recognition →
/// review → inventory. Port of the web app's src/main.ts.
@MainActor
final class AppModel: ObservableObject {
    enum Sheet: String, Identifiable {
        case inventory, settings, log
        var id: String { rawValue }
    }

    struct Toast: Equatable {
        let id = UUID()
        let text: String
    }

    struct Flight: Identifiable {
        let id = UUID()
        let image: URL
        let from: CGRect
    }

    @Published var settings: Settings {
        didSet { settingsChanged(old: oldValue) }
    }

    @Published private(set) var calibration: Calibration?
    @Published private(set) var motionState: MotionState = .stopped
    @Published private(set) var motionLevel = 0.0
    @Published private(set) var quality: Quality?
    @Published private(set) var frameSize: (w: Int, h: Int) = (0, 0)
    @Published private(set) var processing = false
    @Published private(set) var queued = 0
    @Published private(set) var userPaused = false
    @Published var sheet: Sheet? {
        didSet {
            updateActive()
            parkCamera(old: oldValue)
        }
    }
    @Published private(set) var calibrating = false
    @Published private(set) var review: ReviewModel?
    @Published private(set) var shutterCount = 0
    @Published var toast: Toast?
    @Published private(set) var undoEntryId: String?
    @Published private(set) var cameraError: String?
    @Published private(set) var started = false
    @Published var flight: Flight?
    /// Screen rectangle of the bottom-left counter (fly-to target).
    @Published var counterFrame: CGRect = .zero
    @Published private(set) var counterBump = 0
    /// Free scan: a tap is being turned into a capture (focus, find the card, pick its title side).
    @Published private(set) var finding = false
    /// Free scan: the card outline the last tap found (normalised frame points), shown briefly.
    @Published private(set) var foundQuad: [Point]?
    /// Demo mode: the still picture shown instead of the camera.
    @Published private(set) var demoPicture: UIImage?
    /// Demo mode: what the inventory should show next (opened by the demo walk-through, not by the user).
    @Published var demoRoute: DemoRoute?
    /// The torch as the user left it: kept while the camera is off (settings, inventory, background) and
    /// switched back on with it.
    @Published private(set) var torchWanted = false
    /// The torch brightness panel (long-press on the torch button).
    @Published var torchPanel = false
    /// The daily price extract the app uses (MTGJSON date, publish time); nil until loaded.
    @Published private(set) var priceMeta: DailyPrices.Meta?
    /// When the price data was last checked by the user (Settings → Advanced → Prices → Update).
    @Published private(set) var pricesCheckedAt: Date?
    @Published private(set) var updatingPrices = false
    private var foundTask: Task<Void, Never>?

    let camera = CameraController()
    let frames = FrameProcessor()
    let inventory = InventoryStore()
    let scanLog = ScanLogStore()
    let sound = SoundPlayer()
    let scryfall = ScryfallClient(userAgent: "Cardfall-iOS/\(Config.version)")
    /// Daily price extract + history (Cardmarket, TCGplayer, Card Kingdom).
    let daily = DailyPrices(base: Config.pricesBase)

    private var captureQueue: [Capture] = []
    private var reviewQueue: [(ScanEntry, Recognition, Data)] = []
    private var undoTask: Task<Void, Never>?
    private var toastTask: Task<Void, Never>?

    init() {
        settings = Prefs.loadSettings()
        calibration = Prefs.loadCalibration()
        camera.onFrame = { [frames] pb in frames.process(pb) }
        frames.onState = { [weak self] s, level in
            self?.motionState = s
            self?.motionLevel = level
        }
        frames.onQuality = { [weak self] q in self?.quality = q }
        frames.onShutter = { [weak self] in self?.shutter() }
        frames.onCapture = { [weak self] cap in self?.enqueue(cap) }
        frames.onFrameSize = { [weak self] w, h in
            self?.frameSize = (w, h)
            self?.rebuildGeometry()
        }
        applySettings()
        Task {
            _ = await scryfall.knownSetCodes()
            await inventory.refreshPrices(client: scryfall, daily: daily)
            priceMeta = await daily.loadMeta()
        }
    }

    // MARK: Status

    var freeMode: Bool { settings.scanMode == .free }

    var statusText: String {
        if !started { return "Starting…" }
        if processing || !captureQueue.isEmpty { return "Reading…" + (queued > 0 ? " (+\(queued))" : "") }
        if freeMode { return finding ? "Finding card…" : "Tap a card to scan" }
        if calibration == nil { return "Not calibrated" }
        return motionState.label
    }

    var statusColor: Color {
        if !started { return Theme.muted }
        if processing || !captureQueue.isEmpty || finding { return Theme.ok }
        if freeMode { return Theme.good }
        if calibration == nil { return Theme.muted }
        switch motionState {
        case .idle: return Theme.good
        case .motion: return Theme.bad
        case .settling: return Theme.ok
        case .paused, .stopped: return Theme.muted
        }
    }

    var geometry: CardGeometry? { frames.geom }

    // MARK: Startup

    func start() async {
        if Config.demo {
            await Demo.run(self)
            return
        }
        do {
            try await startCamera()
            cameraError = nil
            started = true
            UIApplication.shared.isIdleTimerDisabled = true
            if !freeMode {
                if calibration == nil { openCalibration() }
                if let cal = calibration { meterOnCollector(cal, lock: false) }
            }
            updateActive()
        } catch {
            cameraError = error.localizedDescription
        }
    }

    /// Camera off in the background (iOS stops it anyway); back on, unchanged, when the app returns.
    func scenePhaseChanged(_ p: ScenePhase) {
        guard started else { return }
        switch p {
        case .active:
            Task { await restartCamera() }
            UIApplication.shared.isIdleTimerDisabled = true
            frames.resetReference()
        case .background:
            camera.stop()
            UIApplication.shared.isIdleTimerDisabled = false
        default: break
        }
    }

    private func settingsChanged(old: Settings) {
        Prefs.save(settings)
        applySettings()
        if old.scanMode != settings.scanMode {
            applyScanMode()
        } else if old.resolution != settings.resolution || old.lens != settings.lens {
            Task { await restartCamera() }
        }
    }

    /// Card drop uses the calibration (zoom, locked focus, motion capture); Free scan uses none of it.
    private func applyScanMode() {
        userPaused = false
        foundQuad = nil
        rebuildGeometry()
        Task {
            await restartCamera()
            if freeMode {
                camera.unlockFocus()
            } else if calibration == nil {
                openCalibration()
            } else {
                frames.resetReference()
            }
            updateActive()
        }
        updateActive()
    }

    /// Starts the camera with the calibrated zoom and focus (Card drop) or the main lens and autofocus (Free scan).
    private func startCamera() async throws {
        if Config.demo { return }
        let cal = freeMode ? nil : calibration
        try await camera.start(settings: settings, zoom: cal?.zoom, lensPosition: cal?.lensPosition)
    }

    private func applySettings() {
        frames.sensitivity = settings.sensitivity
        frames.stableMs = settings.stableMs
        sound.enabled = settings.sound
        sound.volume = Float(settings.volume)
        sound.haptics = settings.haptics
    }

    /// (Re)starts the camera unless a sheet covers the scanner (it starts when the sheet closes).
    func restartCamera() async {
        guard sheet == nil else { return }
        do {
            try await startCamera()
            if torchWanted { camera.setTorch(true, level: Float(settings.torchLevel)) }
        } catch {
            cameraError = error.localizedDescription
        }
    }

    /// Settings, inventory and the scan log cover the scanner: the camera (and torch) is off meanwhile.
    private func parkCamera(old: Sheet?) {
        if sheet != nil { torchPanel = false }
        guard started, !Config.demo, (old == nil) != (sheet == nil) else { return }
        if sheet != nil {
            camera.stop()
        } else {
            Task {
                await restartCamera()
                frames.resetReference()
            }
        }
    }

    // MARK: Geometry

    func rebuildGeometry() {
        guard !freeMode, let cal = calibration, frameSize.w > 0 else {
            frames.geom = nil
            return
        }
        if cal.aspectMismatch(frameSize.w, frameSize.h) {
            frames.geom = nil
            showToast("Camera picture changed shape since calibration — please recalibrate.")
            openCalibration()
            return
        }
        frames.geom = CardGeometry(cal, frameW: frameSize.w, frameH: frameSize.h)
    }

    /// Focus and exposure on the collector line (optionally locking focus there).
    private func meterOnCollector(_ cal: Calibration, lock: Bool) {
        guard frameSize.w > 0, let g = CardGeometry(cal, frameW: frameSize.w, frameH: frameSize.h) else { return }
        let q = g.roiQuad(cal.collectorRoi)
        let c = CGPoint(x: q.map(\.x).reduce(0, +) / 4 / Double(frameSize.w), y: q.map(\.y).reduce(0, +) / 4 / Double(frameSize.h))
        Task {
            if cal.lensPosition != nil && settings.lockFocus && !lock { return } // already locked at start
            let lp = await camera.meter(at: c, lockAfter: lock)
            if lock, let lp, var current = calibration {
                current.lensPosition = lp
                calibration = current
                Prefs.save(current)
            }
        }
    }

    // MARK: Active state (motion detection runs only when nothing else is in front)

    private func updateActive() {
        frames.active = !freeMode && started && calibration != nil && !calibrating && sheet == nil && review == nil && !userPaused
        frames.measureQuality = started && (calibrating || (!freeMode && sheet == nil && review == nil))
    }

    /// A tap on the camera picture: Free scan reads the card there; Card drop pauses / resumes capture.
    func tapped(at p: Point) {
        if freeMode {
            guard sheet == nil, review == nil else { return }
            Task { await freeScan(at: p) }
        } else {
            togglePause()
        }
    }

    func togglePause() {
        guard calibration != nil, !calibrating, sheet == nil, review == nil else { return }
        userPaused.toggle()
        updateActive()
    }

    func scanNow() {
        if freeMode {
            Task { await freeScan(at: nil) }
            return
        }
        guard calibration != nil else { return openCalibration() }
        frames.forceCapture()
    }

    // MARK: Free scan

    /// Focus where the user tapped, find the card (the one under the finger first), pick its title side by
    /// reading the collector line both ways, then capture it like a drop.
    func freeScan(at tap: Point?) async {
        guard started, !finding else { return }
        finding = true
        defer { finding = false }
        if let tap { _ = await camera.meter(at: CGPoint(x: tap.x, y: tap.y), lockAfter: false) }
        let sets = await scryfall.knownSetCodes()
        let cap: Capture? = await withCheckedContinuation { cont in
            frames.requestFrame { pb in
                CVPixelBufferLockBaseAddress(pb, .readOnly)
                let quad = CardDetector.detect(pb, near: tap)
                let luma = quad == nil ? nil : Luma(pb)?.all
                CVPixelBufferUnlockBaseAddress(pb, .readOnly)
                let W = CVPixelBufferGetWidth(pb), H = CVPixelBufferGetHeight(pb)
                guard let quad, let luma else { return cont.resume(returning: nil) }
                DispatchQueue.global(qos: .userInitiated).async {
                    let q = CardDetector.pickTitleSide(quad, frame: luma, frameW: W, frameH: H, knownSets: sets)
                    let cal = Calibration(corners: q.map { Point(x: $0.x / Double(W), y: $0.y / Double(H)) }, videoW: W, videoH: H)
                    guard let g = CardGeometry(cal, frameW: W, frameH: H) else { return cont.resume(returning: nil) }
                    // Upright gray picture of the whole card for the scan log and the "not recognised" review.
                    let card = g.warp(luma, CardRect(u0: 0, v0: 0, u1: 1, v1: 1), pxPerMm: 4)
                    let thumb = card.cgImage.flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.7) } ?? Data()
                    cont.resume(returning: Capture(id: newId(), time: Date(), geom: g, collector: luma.crop(g.roiBox(cal.collectorRoi)),
                                                   title: luma.crop(g.roiBox(cal.titleRoi)), thumb: thumb))
                }
            }
        }
        guard let cap else {
            showToast(tap == nil ? "No card found — hold the phone over one card (whole card in view) and tap it."
                                 : "No card under your finger — tap inside the card (whole card in view).")
            sound.fail()
            return
        }
        foundQuad = cap.geom.cal.corners
        foundTask?.cancel()
        foundTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_200_000_000)
            if !Task.isCancelled { self?.foundQuad = nil }
        }
        shutter()
        enqueue(cap)
    }

    // MARK: Calibration

    func openCalibration() {
        sheet = nil
        torchPanel = false
        calibrating = true
        camera.unlockFocus()
        updateActive()
    }

    func cancelCalibration() {
        calibrating = false
        if let cal = calibration { meterOnCollector(cal, lock: settings.lockFocus) }
        updateActive()
    }

    func saveCalibration(corners: [Point], collectorRoi: CardRect, titleRoi: CardRect) {
        guard frameSize.w > 0 else { return }
        let cal = Calibration(corners: corners, videoW: frameSize.w, videoH: frameSize.h, zoom: Double(camera.zoom), lens: settings.lens,
                              collectorRoi: collectorRoi, titleRoi: titleRoi)
        calibration = cal
        Prefs.save(cal)
        calibrating = false
        userPaused = false
        rebuildGeometry()
        frames.resetReference()
        meterOnCollector(cal, lock: settings.lockFocus)
        updateActive()
        showToast("Calibration saved")
    }

    /// Finds the card in the current frame (Vision rectangles) and picks the title side by reading both ways.
    func autoDetect() async -> [Point]? {
        let sets = await scryfall.knownSetCodes()
        return await withCheckedContinuation { (cont: CheckedContinuation<[Point]?, Never>) in
            frames.requestFrame { pb in
                CVPixelBufferLockBaseAddress(pb, .readOnly)
                let quad = CardDetector.detect(pb)
                let luma = Luma(pb)?.all
                CVPixelBufferUnlockBaseAddress(pb, .readOnly)
                let W = CVPixelBufferGetWidth(pb), H = CVPixelBufferGetHeight(pb)
                guard let quad, let luma else { return cont.resume(returning: nil) }
                DispatchQueue.global(qos: .userInitiated).async {
                    let q = CardDetector.pickTitleSide(quad, frame: luma, frameW: W, frameH: H, knownSets: sets)
                    cont.resume(returning: q.map { Point(x: $0.x / Double(W), y: $0.y / Double(H)) })
                }
            }
        }
    }

    // MARK: Capture → recognise → review

    private func shutter() {
        shutterCount += 1
        sound.shutter()
    }

    private func enqueue(_ cap: Capture) {
        captureQueue.append(cap)
        queued = max(0, captureQueue.count - 1)
        Task { await processQueue() }
    }

    private func processQueue() async {
        guard !processing else { return }
        processing = true
        defer {
            processing = false
            queued = 0
        }
        while !captureQueue.isEmpty {
            let cap = captureQueue.removeFirst()
            queued = captureQueue.count
            let reader = VisionCaptureReader(capture: cap)
            let quality = cap.geom.quality(cap.collector, cap.geom.cal.collectorRoi)
            let detectFoil = settings.detectFoil
            let client = scryfall
            var rec = await Task.detached(priority: .userInitiated) {
                await recognize(reader: reader, lookup: client, detectFoil: detectFoil, quality: quality)
            }.value
            rec.log.insert("Collector crop at \(Int(Config.ocrPxPerMm)) px/mm, \(String(format: "%.1f", quality.pxPerMm)) camera px/mm, \(cap.frames) frame(s) averaged", at: 0)
            let crops = await Task.detached(priority: .utility) { reader.crops() }.value
            let thumbURL = "data:image/jpeg;base64," + cap.thumb.base64EncodedString()
            let entry = ScanEntry(id: cap.id, thumb: thumbURL, crops: crops, rec: rec, time: cap.time)
            scanLog.add(entry)
            if rec.empty {
                showToast("No card text found — empty zone? (kept in the scan log)")
                continue
            }
            reviewQueue.append((entry, rec, cap.thumb))
            pumpReview()
        }
    }

    private func pumpReview() {
        guard review == nil, !reviewQueue.isEmpty else { return }
        let (entry, rec, thumb) = reviewQueue.removeFirst()
        let r = ReviewModel(entry: entry, rec: rec, thumb: thumb, duration: Double(settings.reviewMs) / 1000, client: scryfall, ck: daily, sound: sound)
        r.onInteract = { [weak self] _ in self?.updateActive() }
        r.onFinish = { [weak self] res in self?.reviewFinished(res) }
        review = r
        updateActive()
        r.begin()
    }

    /// Where the review's card image is on screen (for the flight into the counter).
    var reviewCardFrame: CGRect = .zero

    private func reviewFinished(_ res: ReviewModel.Result) {
        if res.removed {
            scanLog.remove(res.entry.id)
        } else if let card = res.card {
            var handle: CopyHandle?
            inventory.update { inv in
                handle = inv.addCopy(card, finish: res.finish, condition: settings.defaultCondition, status: settings.defaultStatus, daily: res.daily)
            }
            var e = res.entry
            e.inventory = handle
            scanLog.update(e.id) { $0 = e }
            showUndo(e.id)
            if let img = card.image(.normal).flatMap(URL.init(string:)), reviewCardFrame != .zero, !UIAccessibility.isReduceMotionEnabled {
                flight = Flight(image: img, from: reviewCardFrame)
            } else {
                counterBump += 1
            }
        } else {
            scanLog.update(res.entry.id) { $0 = res.entry }
        }
        review = nil
        reviewCardFrame = .zero
        updateActive()
        pumpReview()
    }

    func flightLanded() {
        flight = nil
        counterBump += 1
    }

    // MARK: Undo

    private func showUndo(_ id: String) {
        undoEntryId = id
        undoTask?.cancel()
        undoTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            if !Task.isCancelled { self?.undoEntryId = nil }
        }
    }

    func undoLast() {
        guard let id = undoEntryId else { return }
        undo(entryId: id)
        undoEntryId = nil
        showToast("Last card removed")
    }

    /// Removes the inventory copy a scan created, and the scan.
    func undo(entryId id: String) {
        if let e = scanLog.entries.first(where: { $0.id == id }), let h = e.inventory {
            inventory.update { inv in
                if let holder = inv.findCopy(h.copyId) { inv.removeCopy(holder.key, h.copyId) }
            }
        }
        scanLog.remove(id)
    }

    // MARK: Toast

    func showToast(_ text: String) {
        toast = Toast(text: text)
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            if !Task.isCancelled { self?.toast = nil }
        }
    }

    // MARK: Torch / zoom

    func toggleTorch() {
        torchWanted.toggle()
        camera.setTorch(torchWanted, level: Float(settings.torchLevel))
        if torchWanted && !UserDefaults.standard.bool(forKey: "cardfall.torchHintShown") {
            UserDefaults.standard.set(true, forKey: "cardfall.torchHintShown")
            showToast("Tip: hold the torch button to set its brightness")
        }
    }

    /// Torch on or off without the first-use tip (brightness panel).
    func setTorch(_ on: Bool) {
        torchWanted = on
        camera.setTorch(on, level: Float(settings.torchLevel))
    }

    /// Torch brightness (0.05–1), applied live while the torch is on and remembered for next time.
    func setTorchLevel(_ level: Double) {
        let l = min(1, max(0.05, level))
        if settings.torchLevel != l { settings.torchLevel = l }
        if torchWanted { camera.setTorch(true, level: Float(l)) }
    }

    // MARK: Prices

    /// Fetches the newest published price extract (bypassing caches) and re-prices the whole inventory.
    /// "Updating…" stays at least two seconds, so a fast update still reads as one.
    func updatePrices() async {
        guard !updatingPrices else { return }
        updatingPrices = true
        let started = Date()
        let message: String
        if let m = await daily.reload() {
            priceMeta = m
            let n = await inventory.refreshPrices(client: scryfall, daily: daily, force: true)
            pricesCheckedAt = Date()
            message = n > 0 ? "Prices of \(m.date) applied to \(n) printing\(n == 1 ? "" : "s")" : "Prices of \(m.date) loaded"
        } else {
            message = "Could not reach the price server — try again later."
        }
        let left = 2 - Date().timeIntervalSince(started)
        if left > 0 { try? await Task.sleep(nanoseconds: UInt64(left * 1_000_000_000)) }
        updatingPrices = false
        showToast(message)
    }

    // MARK: Debug export

    func debugExport() -> URL? {
        var context: [String: String] = [
            "device": UIDevice.current.model,
            "system": "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
            "camera": camera.label,
            "frame": "\(frameSize.w)x\(frameSize.h)",
            "zoom": String(format: "%.2f", Double(camera.zoom)),
            "wideZoom": String(format: "%.2f", Double(camera.wideZoom)),
            "torch": camera.torchOn ? "on" : "off",
            "screen": "\(Int(UIScreen.main.bounds.width))x\(Int(UIScreen.main.bounds.height))@\(UIScreen.main.scale)",
        ]
        if let lp = calibration?.lensPosition { context["lensPosition"] = String(format: "%.3f", lp) }
        let payload = DebugExport(version: "\(Config.version) (\(Config.build))", userAgent: "Cardfall-iOS", context: context, settings: settings,
                                  calibration: calibration, entries: scanLog.entries)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? enc.encode(payload) else { return nil }
        let day = String(isoNow().prefix(10))
        return Files.temp("cardfall-scans-\(day).json", data)
    }

    // MARK: Backup

    func backupFile() -> URL? {
        let b = BackupFile(inventory: inventory.items, settings: settings, calibration: calibration)
        guard let data = try? encodeBackup(b) else { return nil }
        Prefs.lastBackup = Date()
        return Files.temp("cardfall-backup-\(String(isoNow().prefix(10))).json", data)
    }

    /// Restores a backup; returns the number of cards in the inventory afterwards (the caller shows the result).
    @discardableResult
    func restore(_ b: BackupFile, replace: Bool) -> Int {
        inventory.update { $0.importItems(b.inventory, replace: replace) }
        settings = restoredSettings(current: settings, backup: b.settings)
        if calibration == nil, let cal = b.calibration {
            calibration = cal
            Prefs.save(cal)
            rebuildGeometry()
        }
        return inventory.inventory.copyCount
    }
}

// MARK: Demo (screenshots on a simulator; see Demo.swift)

/// Screens the demo opens: a card sheet, its price history (scrolled to), Movers, or none; the end of Settings.
enum DemoRoute: Equatable {
    case item(String), itemHistory, movers, close, settings(String)
}

extension AppModel {
    /// A still picture instead of the camera, calibrated on the card in it. `frame` is the landscape frame
    /// the picture stands for (it is shown rotated upright, like the camera).
    func demoStart(picture: UIImage, frame: (w: Int, h: Int), calibration cal: Calibration) {
        demoPicture = picture
        frameSize = frame
        calibration = cal
        Prefs.save(cal)
        motionState = .idle
        started = true
        rebuildGeometry()
        updateActive()
    }

    /// Shows a review as if the recognition had produced it.
    func demoReview(entry: ScanEntry, rec: Recognition, thumb: Data) {
        scanLog.add(entry)
        shutter()
        reviewQueue.append((entry, rec, thumb))
        pumpReview()
    }

    /// The outline Free scan draws around the card it found.
    func demoFound(_ quad: [Point]?) {
        foundQuad = quad
    }
}

