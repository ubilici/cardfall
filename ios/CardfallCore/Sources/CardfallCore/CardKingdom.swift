import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Card Kingdom retail (what CK sells it for) and buylist (what CK pays), USD, NM.
public struct CkPrice: Equatable, Sendable {
    public var retail: Double?
    public var buylist: Double?

    public init(retail: Double? = nil, buylist: Double? = nil) {
        self.retail = retail
        self.buylist = buylist
    }
}

/// Card Kingdom prices from the daily MTGJSON extract that the web app's Pages workflow publishes
/// (`prices/ck/meta.json` + 16 shards `prices/ck/<first hex char of the Scryfall id>.json`).
/// Each row: [retail normal, foil, etched, buylist normal, foil, etched]; trailing nulls are omitted.
public actor CardKingdomPrices {
    public struct Meta: Codable, Sendable {
        public let date: String
        public let count: Int
    }

    private let base: URL
    private let session: URLSession
    private var meta: Meta??
    private var shards: [String: [String: [Double?]]?] = [:]

    public init(base: URL, session: URLSession = .shared) {
        self.base = base
        self.session = session
    }

    public func loadMeta() async -> Meta? {
        if let meta { return meta }
        let m = try? await fetch(Meta.self, "meta.json")
        meta = .some(m)
        return m
    }

    private func fetch<T: Decodable>(_ type: T.Type, _ name: String) async throws -> T? {
        let (data, response) = try await session.data(from: base.appendingPathComponent(name))
        guard ((response as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return nil }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func shard(_ prefix: String) async -> [String: [Double?]]? {
        if let s = shards[prefix] { return s }
        guard let m = await loadMeta() else { return nil }
        var comps = URLComponents(url: base.appendingPathComponent("\(prefix).json"), resolvingAgainstBaseURL: false)
        comps?.queryItems = [URLQueryItem(name: "d", value: m.date)]
        var s: [String: [Double?]]? = nil
        if let url = comps?.url, let res = try? await session.data(from: url), (res.1 as? HTTPURLResponse)?.statusCode == 200 {
            s = try? JSONDecoder().decode([String: [Double?]].self, from: res.0)
        }
        shards[prefix] = .some(s)
        return s
    }

    static func finishIndex(_ f: Finish) -> Int { f == .foil ? 1 : f == .etched ? 2 : 0 }

    public func prices(_ scryfallId: String, _ finish: Finish) async -> CkPrice {
        guard let first = scryfallId.lowercased().first, let row = await shard(String(first))?[scryfallId] else { return CkPrice() }
        let i = Self.finishIndex(finish)
        let at = { (k: Int) -> Double? in k < row.count ? row[k] : nil }
        return CkPrice(retail: at(i), buylist: at(3 + i))
    }
}
