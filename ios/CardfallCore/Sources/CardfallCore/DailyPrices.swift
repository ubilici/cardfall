import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// Prices from the daily MTGJSON extract that the web app's Pages workflow publishes (scripts/fetch-prices.mjs):
//   prices/v2/meta.json                  { date, count, history: { from, days } | null }
//   prices/v2/<first hex char>.json      { scryfallId: { c, t, k, b, t7: [normal, foil, etched], u: [CK link codes] } }
//   prices/hist/<first 2 hex chars>.json { from, days, cards: { scryfallId: { c, t, k: [day arrays per finish] } } }
// c = Cardmarket (EUR), t = TCGplayer (USD), k = Card Kingdom (USD), b = Card Kingdom buylist (USD).
// Port of src/prices.ts.

/// Card Kingdom retail (what CK sells it for), buylist (what CK pays), USD, NM, and the page of the printing.
public struct CkPrice: Equatable, Sendable {
    public var retail: Double?
    public var buylist: Double?
    public var link: String?

    public init(retail: Double? = nil, buylist: Double? = nil, link: String? = nil) {
        self.retail = retail
        self.buylist = buylist
        self.link = link
    }
}

/// One printing in today's extract; each array is [normal, foil, etched] with trailing nulls omitted.
public struct PriceRow: Codable, Equatable, Sendable {
    public var c: [Double?]?
    public var t: [Double?]?
    public var k: [Double?]?
    public var b: [Double?]?
    public var t7: [Double?]?
    public var u: [String?]?

    public init(c: [Double?]? = nil, t: [Double?]? = nil, k: [Double?]? = nil, b: [Double?]? = nil, t7: [Double?]? = nil, u: [String?]? = nil) {
        self.c = c
        self.t = t
        self.k = k
        self.b = b
        self.t7 = t7
        self.u = u
    }
}

/// What one finish of a row holds.
public struct RowPrices: Equatable, Sendable {
    public var cardmarket: Double?
    public var tcgplayer: Double?
    public var cardkingdom: Double?
    public var ckBuylist: Double?
    public var tcg7: Double?
    public var ckLink: String?

    public init(cardmarket: Double? = nil, tcgplayer: Double? = nil, cardkingdom: Double? = nil, ckBuylist: Double? = nil,
                tcg7: Double? = nil, ckLink: String? = nil) {
        self.cardmarket = cardmarket
        self.tcgplayer = tcgplayer
        self.cardkingdom = cardkingdom
        self.ckBuylist = ckBuylist
        self.tcg7 = tcg7
        self.ckLink = ckLink
    }

    public init(_ row: PriceRow?, _ finish: Finish) {
        let i = finishIndex(finish)
        func at<T>(_ a: [T?]?) -> T? {
            guard let a, i < a.count else { return nil }
            return a[i]
        }
        cardmarket = at(row?.c)
        tcgplayer = at(row?.t)
        cardkingdom = at(row?.k)
        ckBuylist = at(row?.b)
        tcg7 = at(row?.t7)
        ckLink = cardKingdomLink(at(row?.u))
    }

    public var ck: CkPrice { CkPrice(retail: cardkingdom, buylist: ckBuylist, link: ckLink) }
}

public func finishIndex(_ f: Finish) -> Int { f == .foil ? 1 : f == .etched ? 2 : 0 }

/// Card Kingdom page of a printing + finish (MTGJSON redirect link).
public func cardKingdomLink(_ code: String?) -> String? {
    guard let code, !code.isEmpty else { return nil }
    return "https://mtgjson.com/links/\(code)"
}

/// Card name as plain search words: no quotes, slashes or other punctuation ("Teferi's" → "Teferi s").
func storeSearchText(_ name: String) -> String {
    let kept = name.unicodeScalars.map { u -> Character in
        CharacterSet.letters.contains(u) || CharacterSet.decimalDigits.contains(u) || u == "," || u == "-" ? Character(u) : " "
    }
    return String(kept).split(separator: " ").joined(separator: " ")
}

/// Cardmarket's firewall blocks links that look like an attack ("Sorry, you have been blocked"): tracking
/// parameters (`referrer`, `utm_*`, as in Scryfall's purchase links) and quotes in the search text
/// (`Teferi's Reproach`). Keeps only the product id / search text, the latter without punctuation.
public func cleanCardmarketLink(_ href: String) -> String {
    guard var c = URLComponents(string: href), let host = c.host, host == "cardmarket.com" || host.hasSuffix(".cardmarket.com") else { return href }
    var keep: [URLQueryItem] = []
    if let id = c.queryItems?.first(where: { $0.name == "idProduct" })?.value, !id.isEmpty, id.allSatisfy(\.isNumber) {
        keep.append(URLQueryItem(name: "idProduct", value: id))
    }
    if let q = c.queryItems?.first(where: { $0.name == "searchString" })?.value {
        keep.append(URLQueryItem(name: "searchString", value: storeSearchText(q.replacingOccurrences(of: "+", with: " "))))
    }
    c.queryItems = keep.isEmpty ? nil : keep
    c.fragment = nil
    return c.string ?? href
}

/// Fallback when there is no exact link: the store's search for the card name.
public func storeSearchLink(_ site: Site, _ name: String) -> String {
    let q = (site == .cardmarket ? storeSearchText(name) : name).addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? name
    switch site {
    case .cardmarket: return "https://www.cardmarket.com/en/Magic/Products/Search?searchString=\(q)"
    case .tcgplayer: return "https://www.tcgplayer.com/search/magic/product?productLineName=magic&q=\(q)"
    case .cardkingdom: return "https://www.cardkingdom.com/catalog/search?search=header&filter%5Bname%5D=\(q)"
    }
}

// MARK: - history

/// Daily NM prices of one printing + finish per site (site currency, nil = no price that day).
public struct PriceHistory: Equatable, Sendable {
    /// Date of the first value (YYYY-MM-DD).
    public var from: String
    public var days: Int
    public var series: [Site: [Double?]]

    public init(from: String, days: Int, series: [Site: [Double?]]) {
        self.from = from
        self.days = days
        self.series = series
    }
}

/// A history file: day arrays in cents, delta-encoded.
public struct HistoryShard: Codable, Sendable {
    public struct Card: Codable, Sendable {
        public var c: [[Int?]?]?
        public var t: [[Int?]?]?
        public var k: [[Int?]?]?
    }

    public var from: String
    public var days: Int
    public var cards: [String: Card]

    /// History of one printing + finish, or nil.
    public func history(_ scryfallId: String, _ finish: Finish) -> PriceHistory? {
        guard let card = cards[scryfallId] else { return nil }
        let i = finishIndex(finish)
        var series: [Site: [Double?]] = [:]
        let all: [(Site, [[Int?]?]?)] = [(.cardmarket, card.c), (.tcgplayer, card.t), (.cardkingdom, card.k)]
        for (site, fins) in all {
            guard let fins, i < fins.count, let arr = fins[i] else { continue }
            series[site] = decodeDeltas(arr).map { $0.map { Double($0) / 100 } }
        }
        return series.isEmpty ? nil : PriceHistory(from: from, days: days, series: series)
    }
}

/// Inverse of the delta encoding of the history files (first price, then changes; nulls skipped).
public func decodeDeltas(_ arr: [Int?]) -> [Int?] {
    var run: Int?
    return arr.map { d in
        guard let d else { return nil }
        run = (run ?? 0) + d
        return run
    }
}

public func addDays(_ date: String, _ n: Int) -> String {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = TimeZone(identifier: "UTC")
    f.dateFormat = "yyyy-MM-dd"
    guard let d = f.date(from: date) else { return date }
    return f.string(from: d.addingTimeInterval(Double(n) * 86_400))
}

/// The last `days` days of one site's history, with the numbers the chart header shows.
public struct HistoryWindow: Equatable, Sendable {
    /// Date of values[0].
    public var from: String
    public var values: [Double?]
    public var first: Double
    public var last: Double
    public var change: Double
    public var pct: Double
    public var low: Double
    public var high: Double

    public init?(_ h: PriceHistory, site: Site, days: Int) {
        guard let all = h.series[site] else { return nil }
        let start = max(0, all.count - days)
        let values = Array(all[start...])
        let known = values.compactMap { $0 }
        guard let first = known.first, let last = known.last else { return nil }
        self.from = addDays(h.from, start)
        self.values = values
        self.first = first
        self.last = last
        change = ((last - first) * 100).rounded() / 100
        pct = first > 0 ? change / first : 0
        low = known.min()!
        high = known.max()!
    }
}

// MARK: - client

public actor DailyPrices {
    public struct Meta: Codable, Sendable {
        public struct History: Codable, Sendable {
            public let from: String
            public let days: Int
        }

        /// MTGJSON's date of the prices (YYYY-MM-DD).
        public let date: String
        public let count: Int
        /// When Cardfall published the extract (ISO 8601).
        public let generatedAt: String?
        public let history: History?

        public init(date: String, count: Int, generatedAt: String? = nil, history: History? = nil) {
            self.date = date
            self.count = count
            self.generatedAt = generatedAt
            self.history = history
        }
    }

    /// `.../prices/` (holds v2/ and hist/).
    private let base: URL
    private let session: URLSession
    private var meta: Meta??
    private var shards: [String: [String: PriceRow]?] = [:]
    private var histShards: [String: HistoryShard?] = [:]

    public init(base: URL, session: URLSession = .shared) {
        self.base = base
        self.session = session
    }

    private func get<T: Decodable>(_ type: T.Type, _ path: String, date: String? = nil, fresh: Bool = false) async -> T? {
        var comps = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        if let date { comps?.queryItems = [URLQueryItem(name: "d", value: date)] }
        guard let url = comps?.url else { return nil }
        var req = URLRequest(url: url)
        // A manual update must not get the copy of meta.json cached before the daily publish.
        if fresh { req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData }
        guard let res = try? await session.data(for: req), (res.1 as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(T.self, from: res.0)
    }

    public func loadMeta() async -> Meta? {
        if let meta { return meta }
        let m = await get(Meta.self, "v2/meta.json")
        meta = .some(m)
        return m
    }

    /// Forgets everything loaded and fetches meta.json again, bypassing caches: picks up a newer extract
    /// published while the app was running. Nil when the server can't be reached (the old data is kept then).
    public func reload() async -> Meta? {
        guard let m = await get(Meta.self, "v2/meta.json", fresh: true) else { return nil }
        if m.date != (meta ?? nil)?.date {
            shards = [:]
            histShards = [:]
        }
        meta = .some(m)
        return m
    }

    /// Today's extract row of a printing, or nil (not in the extract, or the extract is unavailable).
    public func row(_ scryfallId: String) async -> PriceRow? {
        guard let first = scryfallId.lowercased().first else { return nil }
        let prefix = String(first)
        if shards[prefix] == nil {
            var s: [String: PriceRow]?
            if let m = await loadMeta() { s = await get([String: PriceRow].self, "v2/\(prefix).json", date: m.date) }
            shards[prefix] = .some(s)
        }
        guard let s = shards[prefix] ?? nil else { return nil }
        return s[scryfallId]
    }

    public func prices(_ scryfallId: String, _ finish: Finish) async -> RowPrices {
        RowPrices(await row(scryfallId), finish)
    }

    /// 90-day price history of a printing + finish, or nil when there is none.
    public func history(_ scryfallId: String, _ finish: Finish) async -> PriceHistory? {
        let prefix = String(scryfallId.lowercased().prefix(2))
        if histShards[prefix] == nil {
            var s: HistoryShard?
            if let m = await loadMeta(), m.history != nil { s = await get(HistoryShard.self, "hist/\(prefix).json", date: m.date) }
            histShards[prefix] = .some(s)
        }
        guard let s = histShards[prefix] ?? nil else { return nil }
        return s.history(scryfallId, finish)
    }
}
