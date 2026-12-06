import Foundation

// Inventory: one item per (printing, finish, condition); each physical copy has its own status.
// The JSON shape is identical to the web app's, so backups move between the two.
// Port of src/inventory.ts (the storage itself lives in the app).

public enum Condition: String, Codable, CaseIterable, Sendable { case NM, LP, MP, HP, DMG }

public enum CopyStatus: String, Codable, CaseIterable, Sendable {
    case keep, sale, deck

    public var label: String {
        switch self {
        case .keep: return "Keep"
        case .sale: return "For sale"
        case .deck: return "In deck"
        }
    }
}

public enum Currency: String, Codable, CaseIterable, Sendable { case EUR, USD }

public enum Site: String, Codable, CaseIterable, Sendable {
    case cardmarket, tcgplayer, cardkingdom

    public var name: String {
        switch self {
        case .cardmarket: return "Cardmarket"
        case .tcgplayer: return "TCGplayer"
        case .cardkingdom: return "Card Kingdom"
        }
    }

    public var currency: Currency { self == .cardmarket ? .EUR : .USD }

    /// Order in which a single headline price is picked (list rows, price sort, price sound).
    public static let headlineOrder: [Site] = [.tcgplayer, .cardmarket, .cardkingdom]
}

public extension SitePrices {
    /// The first price of the enabled stores in headline order (TCGplayer, Cardmarket, Card Kingdom).
    func headline(_ sites: [Site] = Site.allCases) -> (site: Site, value: Double, currency: Currency)? {
        for s in Site.headlineOrder where sites.contains(s) {
            if let p = self[s] { return (s, p, s.currency) }
        }
        return nil
    }
}

public struct Copy: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var status: CopyStatus
    public var askPrice: Double?
    public var askCurrency: Currency?
    public var addedAt: String

    public init(id: String = newId(), status: CopyStatus = .keep, askPrice: Double? = nil, askCurrency: Currency? = nil, addedAt: String = isoNow()) {
        self.id = id
        self.status = status
        self.askPrice = askPrice
        self.askCurrency = askCurrency
        self.addedAt = addedAt
    }
}

/// NM prices per site for an item's finish (nil = no price). Encoded with explicit nulls like the web app.
public struct SitePrices: Codable, Equatable, Sendable {
    public var cardmarket: Double?
    public var tcgplayer: Double?
    public var cardkingdom: Double?

    public init(cardmarket: Double? = nil, tcgplayer: Double? = nil, cardkingdom: Double? = nil) {
        self.cardmarket = cardmarket
        self.tcgplayer = tcgplayer
        self.cardkingdom = cardkingdom
    }

    public subscript(site: Site) -> Double? {
        get {
            switch site {
            case .cardmarket: return cardmarket
            case .tcgplayer: return tcgplayer
            case .cardkingdom: return cardkingdom
            }
        }
        set {
            switch site {
            case .cardmarket: cardmarket = newValue
            case .tcgplayer: tcgplayer = newValue
            case .cardkingdom: cardkingdom = newValue
            }
        }
    }

    enum CodingKeys: String, CodingKey { case cardmarket, tcgplayer, cardkingdom }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(cardmarket, forKey: .cardmarket)
        try c.encode(tcgplayer, forKey: .tcgplayer)
        try c.encode(cardkingdom, forKey: .cardkingdom)
    }
}

public struct InventoryItem: Codable, Equatable, Identifiable, Sendable {
    public var key: String
    public var scryfallId: String
    public var name: String
    public var set: String
    public var setName: String
    public var number: String
    public var rarity: String
    public var colors: [String]
    public var typeLine: String
    public var image: String?
    public var finish: Finish
    public var condition: Condition
    public var copies: [Copy]
    public var addedAt: String
    public var updatedAt: String
    public var prices: SitePrices
    /// What Card Kingdom pays for one NM copy (USD), from its buylist.
    public var ckBuylist: Double?
    public var pricesUpdatedAt: String?
    /// Release date of the printing (Scryfall `released_at`, YYYY-MM-DD).
    public var releasedAt: String?
    /// TCGplayer NM price 7 days before the price date (from the daily extract), for the 7-day change.
    public var tcg7: Double?
    /// Store pages of this printing (from Scryfall), for the Go buttons.
    public var links: StoreLinks?

    public var id: String { key }

    public init(
        key: String, scryfallId: String, name: String, set: String, setName: String = "", number: String, rarity: String = "",
        colors: [String] = [], typeLine: String = "", image: String? = nil, finish: Finish = .nonfoil, condition: Condition = .NM,
        copies: [Copy] = [], addedAt: String = isoNow(), updatedAt: String = isoNow(), prices: SitePrices = SitePrices(),
        ckBuylist: Double? = nil, pricesUpdatedAt: String? = nil, releasedAt: String? = nil
    ) {
        self.key = key
        self.scryfallId = scryfallId
        self.name = name
        self.set = set
        self.setName = setName
        self.number = number
        self.rarity = rarity
        self.colors = colors
        self.typeLine = typeLine
        self.image = image
        self.finish = finish
        self.condition = condition
        self.copies = copies
        self.addedAt = addedAt
        self.updatedAt = updatedAt
        self.prices = prices
        self.ckBuylist = ckBuylist
        self.pricesUpdatedAt = pricesUpdatedAt
        self.releasedAt = releasedAt
    }

    enum CodingKeys: String, CodingKey {
        case key, scryfallId, name, set, setName, number, rarity, colors, typeLine, image, finish, condition, copies, addedAt, updatedAt
        case prices, ckBuylist, pricesUpdatedAt, releasedAt, tcg7, links
    }

    /// Lenient: older web backups may lack the optional fields.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        scryfallId = try c.decode(String.self, forKey: .scryfallId)
        name = try c.decode(String.self, forKey: .name)
        set = try c.decodeIfPresent(String.self, forKey: .set) ?? ""
        setName = try c.decodeIfPresent(String.self, forKey: .setName) ?? ""
        number = try c.decodeIfPresent(String.self, forKey: .number) ?? ""
        rarity = try c.decodeIfPresent(String.self, forKey: .rarity) ?? ""
        colors = try c.decodeIfPresent([String].self, forKey: .colors) ?? []
        typeLine = try c.decodeIfPresent(String.self, forKey: .typeLine) ?? ""
        image = try c.decodeIfPresent(String.self, forKey: .image)
        finish = try c.decode(Finish.self, forKey: .finish)
        condition = try c.decode(Condition.self, forKey: .condition)
        copies = try c.decode([Copy].self, forKey: .copies)
        addedAt = try c.decodeIfPresent(String.self, forKey: .addedAt) ?? isoNow()
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? addedAt
        prices = try c.decodeIfPresent(SitePrices.self, forKey: .prices) ?? SitePrices()
        ckBuylist = try c.decodeIfPresent(Double.self, forKey: .ckBuylist)
        pricesUpdatedAt = try c.decodeIfPresent(String.self, forKey: .pricesUpdatedAt)
        releasedAt = try c.decodeIfPresent(String.self, forKey: .releasedAt)
        tcg7 = try c.decodeIfPresent(Double.self, forKey: .tcg7)
        links = try c.decodeIfPresent(StoreLinks.self, forKey: .links)
    }

    public func statusCount(_ s: CopyStatus) -> Int { copies.filter { $0.status == s }.count }

    /// Headline price as shown in the list: TCGplayer, else Cardmarket, else Card Kingdom (enabled stores only).
    public func headlinePrice(_ sites: [Site] = Site.allCases) -> (value: Double, currency: Currency)? {
        prices.headline(sites).map { ($0.value, $0.currency) }
    }
}

/// Store pages of a printing; Card Kingdom comes from the daily extract (finish specific).
public struct StoreLinks: Codable, Equatable, Sendable {
    public var cardmarket: String?
    public var tcgplayer: String?

    public init(cardmarket: String? = nil, tcgplayer: String? = nil) {
        self.cardmarket = cardmarket
        self.tcgplayer = tcgplayer
    }

    public init(_ card: ScryCard) {
        cardmarket = card.purchaseUris?.cardmarket
        tcgplayer = card.purchaseUris?.tcgplayer
    }

    public subscript(site: Site) -> String? {
        switch site {
        case .cardmarket: return cardmarket
        case .tcgplayer: return tcgplayer
        case .cardkingdom: return nil
        }
    }
}

/// Prices of one item after a refresh.
public struct ItemPrices: Equatable, Sendable {
    public var prices: SitePrices
    public var ckBuylist: Double?
    public var tcg7: Double?

    public init(prices: SitePrices, ckBuylist: Double? = nil, tcg7: Double? = nil) {
        self.prices = prices
        self.ckBuylist = ckBuylist
        self.tcg7 = tcg7
    }
}

public func itemKey(_ scryfallId: String, _ finish: Finish, _ condition: Condition) -> String {
    "\(scryfallId)|\(finish.rawValue)|\(condition.rawValue)"
}

public func newId() -> String { UUID().uuidString.lowercased() }

private let isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()

public func isoNow() -> String { isoString(Date()) }
public func isoString(_ d: Date) -> String { isoFormatter.string(from: d) }
public func parseIso(_ s: String) -> Date? {
    if let d = isoFormatter.date(from: s) { return d }
    let plain = ISO8601DateFormatter()
    return plain.date(from: s)
}

private func num(_ v: String?) -> Double? {
    guard let v, !v.isEmpty else { return nil }
    return Double(v)
}

/// Scryfall NM prices for a finish (Card Kingdom comes from MTGJSON, merged separately).
public func scryfallPrices(_ card: ScryCard, _ finish: Finish) -> SitePrices {
    let p = card.prices.forFinish(finish)
    return SitePrices(cardmarket: num(p.eur), tcgplayer: num(p.usd), cardkingdom: nil)
}

/// Prices of a copy being added: the daily extract first (same source as the refresh and the history),
/// Scryfall for what it lacks; an existing entry keeps its Card Kingdom prices when the extract has none.
public func newItemPrices(_ card: ScryCard, _ finish: Finish, _ d: RowPrices?, old: InventoryItem? = nil) -> ItemPrices {
    let s = scryfallPrices(card, finish)
    return ItemPrices(
        prices: SitePrices(cardmarket: d?.cardmarket ?? s.cardmarket, tcgplayer: d?.tcgplayer ?? s.tcgplayer,
                           cardkingdom: d?.cardkingdom ?? old?.prices.cardkingdom),
        ckBuylist: d?.ckBuylist ?? old?.ckBuylist,
        tcg7: d.map { $0.tcgplayer != nil ? $0.tcg7 : nil } ?? old?.tcg7
    )
}

public struct CopyHandle: Codable, Equatable, Sendable {
    public var key: String
    public var copyId: String

    public init(key: String, copyId: String) {
        self.key = key
        self.copyId = copyId
    }
}

/// The inventory as a value: every operation of the web app's inventory module. The app persists it.
public struct Inventory: Equatable, Sendable {
    public private(set) var byKey: [String: InventoryItem] = [:]

    public init(_ items: [InventoryItem] = []) {
        for i in items where !i.copies.isEmpty { byKey[i.key] = i }
    }

    public var items: [InventoryItem] { Array(byKey.values) }
    public var copyCount: Int { byKey.values.reduce(0) { $0 + $1.copies.count } }

    public subscript(key: String) -> InventoryItem? { byKey[key] }

    /// Finds the entry holding a copy (keys change when condition/finish are edited; copy ids don't).
    public func findCopy(_ copyId: String) -> InventoryItem? {
        byKey.values.first { $0.copies.contains { $0.id == copyId } }
    }

    private mutating func save(_ item: InventoryItem, now: String = isoNow()) {
        var item = item
        item.updatedAt = now
        if item.copies.isEmpty { byKey[item.key] = nil } else { byKey[item.key] = item }
    }

    private static func newItem(_ card: ScryCard, finish: Finish, condition: Condition, now: String) -> InventoryItem {
        InventoryItem(
            key: itemKey(card.id, finish, condition), scryfallId: card.id, name: card.name, set: card.set, setName: card.setName,
            number: card.collectorNumber, rarity: card.rarity, colors: card.allColors, typeLine: card.typeLine ?? "",
            image: card.image(.small), finish: finish, condition: condition, copies: [], addedAt: now, updatedAt: now
        )
    }

    /// Adds one copy; returns a handle for undo.
    @discardableResult
    public mutating func addCopy(
        _ card: ScryCard, finish: Finish, condition: Condition = .NM, status: CopyStatus = .keep, daily: RowPrices? = nil, now: String = isoNow()
    ) -> CopyHandle {
        let key = itemKey(card.id, finish, condition)
        var item = byKey[key] ?? Self.newItem(card, finish: finish, condition: condition, now: now)
        let p = newItemPrices(card, finish, daily, old: byKey[key])
        item.prices = p.prices
        item.ckBuylist = p.ckBuylist
        item.tcg7 = p.tcg7
        item.pricesUpdatedAt = now
        if item.releasedAt == nil { item.releasedAt = card.releasedAt }
        item.links = StoreLinks(card)
        let copy = Copy(status: status, addedAt: now)
        item.copies.append(copy)
        save(item, now: now)
        return CopyHandle(key: key, copyId: copy.id)
    }

    /// Bulk add from an import: `qty` copies, the first `forSale` of them marked for sale.
    public mutating func addImported(_ card: ScryCard, finish: Finish, condition: Condition, qty: Int, forSale: Int, daily: RowPrices? = nil, now: String = isoNow()) {
        let key = itemKey(card.id, finish, condition)
        var item = byKey[key] ?? Self.newItem(card, finish: finish, condition: condition, now: now)
        item.copies += (0..<qty).map { i in Copy(status: i < forSale ? .sale : .keep, addedAt: now) }
        let p = newItemPrices(card, finish, daily, old: byKey[key])
        item.prices = p.prices
        item.ckBuylist = p.ckBuylist
        item.tcg7 = p.tcg7
        item.pricesUpdatedAt = now
        if item.releasedAt == nil { item.releasedAt = card.releasedAt }
        item.links = StoreLinks(card)
        save(item, now: now)
    }

    /// Adds another copy to an existing entry (same printing, finish, condition).
    public mutating func addCopyLike(_ key: String, status: CopyStatus = .keep) {
        guard var item = byKey[key] else { return }
        item.copies.append(Copy(status: status))
        save(item)
    }

    public mutating func removeCopy(_ key: String, _ copyId: String) {
        guard var item = byKey[key] else { return }
        item.copies.removeAll { $0.id == copyId }
        save(item)
    }

    public mutating func updateCopy(_ key: String, _ copyId: String, _ change: (inout Copy) -> Void) {
        guard var item = byKey[key], let i = item.copies.firstIndex(where: { $0.id == copyId }) else { return }
        change(&item.copies[i])
        save(item)
    }

    /// Moves all copies to another condition (merging with an existing item of that condition). Returns the new key.
    @discardableResult
    public mutating func setCondition(_ key: String, _ condition: Condition) -> String {
        guard let item = byKey[key], item.condition != condition else { return key }
        let newKey = itemKey(item.scryfallId, item.finish, condition)
        byKey[key] = nil
        if var target = byKey[newKey] {
            target.copies += item.copies
            save(target)
        } else {
            var moved = item
            moved.key = newKey
            moved.condition = condition
            save(moved)
        }
        return newKey
    }

    /// Changes foil/non-foil of all copies. Prices of the new finish are fetched on the next refresh.
    @discardableResult
    public mutating func setFinish(_ key: String, _ finish: Finish) -> String {
        guard let item = byKey[key], item.finish != finish else { return key }
        let newKey = itemKey(item.scryfallId, finish, item.condition)
        byKey[key] = nil
        if var target = byKey[newKey] {
            target.copies += item.copies
            save(target)
        } else {
            var moved = item
            moved.key = newKey
            moved.finish = finish
            moved.prices = SitePrices()
            moved.ckBuylist = nil
            moved.tcg7 = nil
            moved.pricesUpdatedAt = nil
            save(moved)
        }
        return newKey
    }

    public mutating func deleteItem(_ key: String) {
        byKey[key] = nil
    }

    /// Applies refreshed prices to every item of a printing.
    public mutating func updatePrices(
        _ scryfallId: String, releasedAt: String? = nil, links: StoreLinks? = nil, now: String = isoNow(), _ update: (Finish) -> ItemPrices
    ) {
        for (key, var item) in byKey where item.scryfallId == scryfallId {
            let u = update(item.finish)
            item.prices = u.prices
            item.ckBuylist = u.ckBuylist
            item.tcg7 = u.tcg7
            item.pricesUpdatedAt = now
            item.releasedAt = releasedAt ?? item.releasedAt
            item.links = links ?? item.links
            item.updatedAt = now
            byKey[key] = item
        }
    }

    /// Replaces (or merges into) the whole inventory.
    public mutating func importItems(_ incoming: [InventoryItem], replace: Bool) {
        let next = replace ? incoming.filter { !$0.copies.isEmpty } : mergeItems(items, incoming)
        byKey = Dictionary(next.map { ($0.key, $0) }, uniquingKeysWith: { a, b in
            var m = a
            m.copies += b.copies
            return m
        })
    }

    /// Store links for older items that had none.
    public mutating func setLinks(_ scryfallId: String, _ links: StoreLinks) {
        for (key, var item) in byKey where item.scryfallId == scryfallId {
            item.links = links
            byKey[key] = item
        }
    }

    /// Printings that need Scryfall on a refresh: missing from the daily extract, or missing a release date / links.
    public func needsScryfall(_ id: String, inExtract: Bool) -> Bool {
        !inExtract || byKey.values.contains { $0.scryfallId == id && ($0.releasedAt == nil || $0.links == nil) }
    }

    /// Printings whose prices are older than a day (or missing a release date or store links).
    public func staleIds(now: Date = Date(), force: Bool = false) -> [String] {
        let cutoff = now.addingTimeInterval(-86_400)
        let stale = byKey.values.filter { i in
            force || i.releasedAt == nil || i.links == nil || (i.pricesUpdatedAt.flatMap(parseIso).map { $0 < cutoff } ?? true)
        }
        return unique(stale.map(\.scryfallId).sorted())
    }
}

/// Merges imported items into existing ones: same entry key → union of copies (by copy id, the existing
/// copy wins); new entries are added as they are.
public func mergeItems(_ existing: [InventoryItem], _ incoming: [InventoryItem]) -> [InventoryItem] {
    var order: [String] = []
    var byKey: [String: InventoryItem] = [:]
    for i in existing {
        if byKey[i.key] == nil { order.append(i.key) }
        byKey[i.key] = i
    }
    for inc in incoming {
        guard var cur = byKey[inc.key] else {
            order.append(inc.key)
            byKey[inc.key] = inc
            continue
        }
        let ids = Set(cur.copies.map(\.id))
        cur.copies += inc.copies.filter { !ids.contains($0.id) }
        if cur.pricesUpdatedAt == nil || (inc.pricesUpdatedAt != nil && inc.pricesUpdatedAt! > cur.pricesUpdatedAt!) {
            cur.prices = inc.prices
            cur.pricesUpdatedAt = inc.pricesUpdatedAt
        }
        byKey[inc.key] = cur
    }
    return order.compactMap { byKey[$0] }.filter { !$0.copies.isEmpty }
}

// MARK: - Sorting

public enum SortKey: String, CaseIterable, Codable, Sendable {
    case addedDesc = "added-desc", addedAsc = "added-asc", priceDesc = "price-desc", priceAsc = "price-asc"
    case releaseDesc = "release-desc", releaseAsc = "release-asc", name

    public var label: String {
        switch self {
        case .addedDesc: return "Recently added"
        case .addedAsc: return "Oldest added"
        case .priceDesc: return "Price: high to low"
        case .priceAsc: return "Price: low to high"
        case .releaseDesc: return "Release: newest"
        case .releaseAsc: return "Release: oldest"
        case .name: return "Name A–Z"
        }
    }
}

private let ISO_PREFIX = Rx("^\\d{4}-")

/// When a copy of this printing was last added (ISO).
func lastAdded(_ i: InventoryItem) -> String {
    i.copies.reduce(i.addedAt) { m, c in ISO_PREFIX.test(c.addedAt) && c.addedAt > m ? c.addedAt : m }
}

/// Sorted copy of `list`. Items without a price or release date go last either way; ties by name. Price sorts use
/// the headline price of the enabled stores, as shown in the list.
public func sortItems(_ list: [InventoryItem], _ key: SortKey, sites: [Site] = Site.allCases) -> [InventoryItem] {
    func byName(_ a: InventoryItem, _ b: InventoryItem) -> Int {
        let n = a.name.localizedCompare(b.name)
        if n != .orderedSame { return n == .orderedAscending ? -1 : 1 }
        return a.set < b.set ? -1 : a.set > b.set ? 1 : 0
    }
    func cmp<T: Comparable>(_ x: T, _ y: T) -> Int { x < y ? -1 : x > y ? 1 : 0 }
    func nullsLast<T: Comparable>(_ get: @escaping (InventoryItem) -> T?, desc: Bool) -> (InventoryItem, InventoryItem) -> Int {
        return { a, b in
            let x = get(a), y = get(b)
            guard let x, let y else {
                if get(a) == nil && get(b) == nil { return byName(a, b) }
                return get(a) == nil ? 1 : -1
            }
            let c = desc ? cmp(y, x) : cmp(x, y)
            return c != 0 ? c : byName(a, b)
        }
    }
    let headline = { (i: InventoryItem) -> Double? in i.prices.headline(sites)?.value }
    let f: (InventoryItem, InventoryItem) -> Int
    switch key {
    case .addedDesc: f = { a, b in let c = cmp(lastAdded(b), lastAdded(a)); return c != 0 ? c : byName(a, b) }
    case .addedAsc: f = { a, b in let c = cmp(lastAdded(a), lastAdded(b)); return c != 0 ? c : byName(a, b) }
    case .priceDesc: f = nullsLast(headline, desc: true)
    case .priceAsc: f = nullsLast(headline, desc: false)
    case .releaseDesc: f = nullsLast({ $0.releasedAt }, desc: true)
    case .releaseAsc: f = nullsLast({ $0.releasedAt }, desc: false)
    case .name: f = byName
    }
    // Stable sort (like JavaScript's Array.prototype.sort).
    return list.enumerated().sorted { a, b in
        let c = f(a.element, b.element)
        return c != 0 ? c < 0 : a.offset < b.offset
    }.map(\.element)
}

// MARK: - Queries

public struct InventoryFilter: Sendable {
    public var text: String?
    /// W U B R G, C = colourless, M = multicolour. Item matches if it matches any selected.
    public var colors: [String]?
    public var set: String?
    public var rarity: String?
    public var status: CopyStatus?
    public var priceSite: Site?
    public var minPrice: Double?
    public var maxPrice: Double?

    public init(text: String? = nil, colors: [String]? = nil, set: String? = nil, rarity: String? = nil, status: CopyStatus? = nil,
                priceSite: Site? = nil, minPrice: Double? = nil, maxPrice: Double? = nil) {
        self.text = text
        self.colors = colors
        self.set = set
        self.rarity = rarity
        self.status = status
        self.priceSite = priceSite
        self.minPrice = minPrice
        self.maxPrice = maxPrice
    }
}

public func matches(_ item: InventoryItem, _ f: InventoryFilter) -> Bool {
    if let t = f.text?.lowercased(), !t.isEmpty {
        if !item.name.lowercased().contains(t) && !item.typeLine.lowercased().contains(t) { return false }
    }
    if let colors = f.colors, !colors.isEmpty {
        let ok = colors.contains { c in c == "C" ? item.colors.isEmpty : c == "M" ? item.colors.count > 1 : item.colors.contains(c) }
        if !ok { return false }
    }
    if let s = f.set, item.set != s.lowercased() { return false }
    if let r = f.rarity, item.rarity != r { return false }
    if let s = f.status, !item.copies.contains(where: { $0.status == s }) { return false }
    if f.minPrice != nil || f.maxPrice != nil {
        guard let p = item.prices[f.priceSite ?? .tcgplayer] else { return false }
        if let mn = f.minPrice, p < mn { return false }
        if let mx = f.maxPrice, p > mx { return false }
    }
    return true
}

public struct SiteTotals: Sendable {
    public var site: Site
    public var currency: Currency
    public var total = 0.0
    public var forSale = 0.0
    public var keep = 0.0
    public var inDeck = 0.0
    /// Copies without a price on this site.
    public var unpriced = 0
    public var top: [(item: InventoryItem, price: Double)] = []

    /// Value of the copies with a status (nil = all).
    public func value(_ status: CopyStatus?) -> Double {
        switch status {
        case nil: return total
        case .sale?: return forSale
        case .keep?: return keep
        case .deck?: return inDeck
        }
    }
}

/// Totals per enabled site in that site's own currency — never summed across currencies.
public func totals(_ list: [InventoryItem], sites: [Site] = Site.allCases) -> [SiteTotals] {
    Site.allCases.filter { sites.contains($0) }.map { site in
        var t = SiteTotals(site: site, currency: site.currency)
        var priced: [(item: InventoryItem, price: Double)] = []
        for item in list {
            guard let p = item.prices[site] else {
                t.unpriced += item.copies.count
                continue
            }
            priced.append((item, p))
            for c in item.copies {
                t.total += p
                switch c.status {
                case .sale: t.forSale += p
                case .keep: t.keep += p
                case .deck: t.inDeck += p
                }
            }
        }
        t.top = Array(priced.enumerated().sorted { a, b in a.element.price != b.element.price ? a.element.price > b.element.price : a.offset < b.offset }.map(\.element).prefix(10))
        return t
    }
}

public struct BuylistTotals: Sendable {
    public var total = 0.0
    public var forSale = 0.0
    public var keep = 0.0
    public var inDeck = 0.0
    public var priced = false

    public func value(_ status: CopyStatus?) -> Double {
        switch status {
        case nil: return total
        case .sale?: return forSale
        case .keep?: return keep
        case .deck?: return inDeck
        }
    }
}

/// Card Kingdom buylist value (USD) per status; `priced` = whether any copy has a buylist price.
public func buylistTotals(_ list: [InventoryItem]) -> BuylistTotals {
    var t = BuylistTotals()
    for item in list {
        guard let p = item.ckBuylist else { continue }
        t.priced = true
        for c in item.copies {
            t.total += p
            switch c.status {
            case .sale: t.forSale += p
            case .keep: t.keep += p
            case .deck: t.inDeck += p
            }
        }
    }
    return t
}

public func formatMoney(_ v: Double?, _ currency: Currency) -> String {
    guard let v else { return "—" }
    let s = String(format: "%.2f", v)
    return currency == .USD ? "$\(s)" : "\(s) €"
}

// MARK: - 7-day change (TCGplayer)

public struct Mover: Equatable, Sendable {
    public var item: InventoryItem
    public var price: Double
    /// Change of one copy over 7 days (USD).
    public var change: Double
    /// Change relative to the price 7 days ago (0.05 = +5 %).
    public var pct: Double
}

/// Items whose TCGplayer price changed over the last 7 days, biggest money change first (per copy).
public func movers(_ items: [InventoryItem], up: Bool, limit: Int = 20) -> [Mover] {
    var out: [Mover] = []
    for item in items where !item.copies.isEmpty {
        guard let now = item.prices.tcgplayer, let then = item.tcg7 else { continue }
        let change = ((now - then) * 100).rounded() / 100
        if up ? change <= 0 : change >= 0 { continue }
        out.append(Mover(item: item, price: now, change: change, pct: then > 0 ? change / then : 0))
    }
    out.sort { a, b in
        if a.change != b.change { return up ? a.change > b.change : a.change < b.change }
        return a.item.name < b.item.name
    }
    return Array(out.prefix(limit))
}

/// TCGplayer value of the copies priced now and 7 days ago, and its change; nil when no copy has both.
public func valueChange(_ items: [InventoryItem], copies: (InventoryItem) -> Int = { $0.copies.count }) -> (value: Double, change: Double, pct: Double)? {
    var value = 0.0, before = 0.0, n = 0
    for item in items {
        guard let now = item.prices.tcgplayer, let then = item.tcg7 else { continue }
        let q = copies(item)
        guard q > 0 else { continue }
        value += now * Double(q)
        before += then * Double(q)
        n += q
    }
    guard n > 0 else { return nil }
    let change = ((value - before) * 100).rounded() / 100
    return (value, change, before > 0 ? change / before : 0)
}
