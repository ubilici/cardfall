import CardfallCore
import Foundation

/// Review window for one recognised capture: shows the card for ~1.5 s with a progress bar. Tap → the timer
/// pauses and the editor opens (set code, number, finish). Asks "Is this …?" when the title names another
/// card and "Foil?" when ★ vs • was unclear. Port of src/ui/review.ts.
@MainActor
final class ReviewModel: ObservableObject, Identifiable {
    enum Question { case name, foil }

    struct Result {
        var entry: ScanEntry
        var removed: Bool
        var card: ScryCard?
        var finish: Finish
        /// The card's prices in the daily extract (nil: not loaded).
        var daily: RowPrices?
    }

    let id = UUID()
    let rec: Recognition
    private(set) var entry: ScanEntry
    let thumb: Data

    @Published private(set) var card: ScryCard?
    @Published private(set) var finish: Finish
    @Published private(set) var editing = false
    @Published private(set) var asking: Question?
    @Published private(set) var picking: Bool
    /// The card's prices in the daily extract (nil while loading).
    @Published private(set) var daily: RowPrices?
    /// Bumped on every new card shown (pop-in animation) and price sound (jackpot sparkles).
    @Published private(set) var popCount = 0
    @Published private(set) var sparkleCount = 0
    // Timer
    @Published private(set) var timerStart: Date?
    @Published private(set) var timerDuration: Double = 1.5
    @Published private(set) var timerElapsed: Double = 0
    // Editor
    @Published var setText = ""
    @Published var numText = ""
    @Published private(set) var editStatus = ""

    private let duration: Double
    private let client: ScryfallClient
    private let ckPrices: DailyPrices
    private let sound: SoundPlayer
    /// Stores whose prices are shown and used for the sound (Settings → Price sources).
    let sites: [Site]
    private var lastSound = ""
    private var timerGen = 0
    private var lookupGen = 0
    /// Set + number of the last lookup (or of the card when the editor opened): unchanged fields do nothing.
    private var lastQuery = ""
    private var done = false
    var onInteract: (Bool) -> Void = { _ in }
    var onFinish: (Result) -> Void = { _ in }

    init(entry: ScanEntry, rec: Recognition, thumb: Data, duration: Double, client: ScryfallClient, ck: DailyPrices, sound: SoundPlayer,
         sites: [Site] = Site.allCases) {
        self.entry = entry
        self.rec = rec
        self.thumb = thumb
        self.duration = duration
        self.client = client
        ckPrices = ck
        self.sound = sound
        self.sites = sites
        card = rec.card
        finish = rec.finish
        picking = rec.status == .choose
    }

    /// Starts the review (called once it is on screen).
    func begin() {
        if picking {
            onInteract(true)
            return
        }
        popCount += 1
        loadCk()
        if rec.status == .matched && rec.nameCheck != nil {
            ask(.name)
        } else if rec.status == .matched && rec.needsFoilAnswer(card) {
            ask(.foil)
        } else if rec.status == .failed {
            sound.fail()
            startTimer(max(duration * 2, 3))
        } else {
            playPrice()
            startTimer(duration)
        }
    }

    var timerRunning: Bool { timerStart != nil }

    // MARK: Questions

    private func ask(_ q: Question) {
        if asking == nil { onInteract(true) }
        asking = q
        stopTimer()
    }

    /// Question answered: the next one, or a short look at the result before it is added.
    private func answered() {
        if rec.needsFoilAnswer(card) && asking != .foil { return ask(.foil) }
        asking = nil
        onInteract(false)
        playPrice()
        startTimer(0.8)
    }

    func answerFoil(_ foil: Bool) {
        guard let c = card else { return }
        finish = finishFor(c, foil: foil)
        apply(c, edited: false)
        asking = .foil
        answered()
    }

    /// "Is this <name>?": keep the set/number match, or take the card the title names.
    func answerName(_ c: ScryCard) {
        if c.id != card?.id {
            finish = finishFor(c, foil: rec.parsed.foil)
            apply(c, edited: true)
            popCount += 1
        }
        answered()
    }

    // MARK: Timer

    private func startTimer(_ d: Double) {
        timerGen += 1
        let gen = timerGen
        timerDuration = d
        timerElapsed = 0
        timerStart = Date()
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(d * 1_000_000_000))
            guard let self, self.timerGen == gen, self.timerStart != nil else { return }
            self.finishReview(removed: false)
        }
    }

    /// Demo screenshots: keeps the review open until `finishReview`.
    func hold() { stopTimer() }

    private func stopTimer() {
        if let s = timerStart { timerElapsed += Date().timeIntervalSince(s) }
        timerStart = nil
        timerGen += 1
    }

    func finishReview(removed: Bool) {
        guard !done else { return }
        done = true
        stopTimer()
        if editing || asking != nil || picking { onInteract(false) }
        editing = false
        asking = nil
        onFinish(Result(entry: entry, removed: removed, card: removed ? nil : card, finish: finish, daily: card == nil ? nil : daily))
    }

    // MARK: Card + prices

    private func apply(_ c: ScryCard?, edited: Bool) {
        card = c
        let method: RecognitionMethod? = edited && c != nil ? (entry.method == .name && rec.status == .choose ? .picked : .manual) : entry.method
        entry.apply(card: c, finish: finish, edited: edited, method: method)
        loadCk()
    }

    /// Daily-extract prices + Card Kingdom page for the current card and finish.
    private func loadCk() {
        daily = nil
        guard let c = card else { return }
        let f = finish
        Task { @MainActor [weak self] in
            guard let self else { return }
            let v = await self.ckPrices.prices(c.id, f)
            if self.card?.id == c.id && self.finish == f { self.daily = v }
        }
    }

    /// Price sound for the current card + finish; replays only when one of them changed.
    private func playPrice() {
        guard let c = card else { return }
        let key = "\(c.id)|\(finish.rawValue)"
        guard key != lastSound else { return }
        lastSound = key
        let f = finish
        if soundPrice(c, f, sites: sites) != nil || !sites.contains(.cardkingdom) {
            if sound.playPrice(c, f, sites: sites) == .jackpot { sparkleCount += 1 }
            return
        }
        // Only Card Kingdom can give the price: wait for the card's row in the daily extract.
        Task { @MainActor [weak self] in
            guard let self else { return }
            let v = await self.ckPrices.prices(c.id, f)
            guard self.lastSound == key, !self.done else { return }
            if self.sound.playPrice(c, f, sites: self.sites, ck: v.cardkingdom) == .jackpot { self.sparkleCount += 1 }
        }
    }

    // MARK: Editing

    func openEditor() {
        guard !editing, !done else { return }
        editing = true
        // The editor answers the open question too (set / number / finish).
        if asking == nil { onInteract(true) }
        asking = nil
        stopTimer()
        setText = card?.set.uppercased() ?? rec.parsed.setCode ?? ""
        numText = card?.collectorNumber ?? rec.parsed.collectorNumber ?? ""
        lastQuery = Self.query(setText, numText)
        editStatus = ""
    }

    /// Re-fetches after the set or number field changed (debounced).
    private static func query(_ set: String, _ num: String) -> String {
        let s = set.trimmingCharacters(in: .whitespaces).lowercased()
        let n = num.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^0+(?=\\d)", with: "", options: .regularExpression)
        return "\(s)|\(n)"
    }

    func fieldsChanged(delay: Double = 0.45) {
        let q = Self.query(setText, numText)
        guard editing, q != lastQuery else { return }
        lastQuery = q
        lookupGen += 1
        let gen = lookupGen
        let parts = q.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        let set = parts[0], num = parts[1]
        guard !set.isEmpty, !num.isEmpty else { return }
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard let self, self.lookupGen == gen else { return }
            self.editStatus = "Looking up…"
            do {
                let c = try await self.client.cardBySetNumber(set, num)
                guard self.lookupGen == gen else { return }
                guard let c else {
                    self.editStatus = "No card \(set.uppercased()) #\(num)"
                    return
                }
                if !c.finishList.contains(self.finish) { self.finish = finishFor(c, foil: self.finish != .nonfoil) }
                self.editStatus = ""
                self.apply(c, edited: true)
                self.popCount += 1
                self.playPrice()
            } catch {
                self.editStatus = error.localizedDescription
            }
        }
    }

    func setFinish(_ f: Finish) {
        finish = f
        apply(card, edited: true)
        playPrice()
    }

    /// The List reprints carry the original set code + a small planeswalker symbol, which OCR reads as the
    /// original printing. Scryfall files them under "plst" as "SET-number".
    var onTheList: Bool { card?.set == "plst" }

    func toggleTheList() {
        guard let c = card else { return }
        if onTheList {
            let parts = c.collectorNumber.split(separator: "-", maxSplits: 1)
            guard parts.count == 2 else { return }
            setText = String(parts[0]).uppercased()
            numText = String(parts[1])
        } else {
            setText = "PLST"
            numText = "\(c.set.uppercased())-\(c.collectorNumber)"
        }
        fieldsChanged(delay: 0)
    }

    // MARK: Printing picker

    func pick(_ c: ScryCard) {
        finish = finishFor(c, foil: rec.parsed.foil)
        apply(c, edited: true)
        entry.method = .picked
        picking = false
        onInteract(false)
        popCount += 1
        loadCk()
        if rec.needsFoilAnswer(c) { return ask(.foil) }
        playPrice()
        startTimer(0.8)
    }

    func enterManually() {
        picking = false
        onInteract(false)
        openEditor()
    }
}
