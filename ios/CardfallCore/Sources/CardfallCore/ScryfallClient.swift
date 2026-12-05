import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// What the recognition flow and the importer need from Scryfall (a fake in tests).
public protocol CardLookup: Sendable {
    func cardBySetNumber(_ set: String, _ number: String) async throws -> ScryCard?
    func cardNamedFuzzy(_ name: String, set: String?) async throws -> ScryCard?
    /// All English paper printings of an exact card name (newest first).
    func printsOf(_ name: String) async throws -> [ScryCard]
    /// Known set codes (lowercase).
    func knownSetCodes() async -> Set<String>
}

public enum ScryfallError: Error, LocalizedError {
    case rateLimited
    case http(Int, String)

    public var errorDescription: String? {
        switch self {
        case .rateLimited: return "Scryfall rate limit hit (429)"
        case let .http(code, path): return "Scryfall \(code) for \(path)"
        }
    }
}

/// Minimal Scryfall client. Scryfall asks for ≤10 requests/s (50–100 ms spacing), an Accept header and an
/// identifying User-Agent. Requests are spaced 110 ms apart; card lookups are cached for the session.
public actor ScryfallClient: CardLookup {
    public static let shared = ScryfallClient()

    private let api = "https://api.scryfall.com"
    private let spacing: TimeInterval = 0.11
    private var nextSlot = Date.distantPast
    private var cache: [String: ScryCard?] = [:]
    private let session: URLSession
    private let userAgent: String
    private let defaults: UserDefaults
    private var sets: Set<String>?

    public init(session: URLSession = .shared, userAgent: String = "Cardfall-iOS/1.0", defaults: UserDefaults = .standard) {
        self.session = session
        self.userAgent = userAgent
        self.defaults = defaults
    }

    /// Reserves the next request slot synchronously (actor-isolated), then waits for it.
    private func waitForSlot() async {
        let now = Date()
        let slot = max(now, nextSlot)
        nextSlot = slot.addingTimeInterval(spacing)
        let wait = slot.timeIntervalSince(now)
        if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
    }

    /// GET/POST a path; nil on 404.
    private func request<T: Decodable>(_ path: String, body: Data? = nil, as type: T.Type) async throws -> T? {
        await waitForSlot()
        guard let url = URL(string: api + path) else { return nil }
        var req = URLRequest(url: url)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        if let body {
            req.httpMethod = "POST"
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { return nil }
        if status == 429 { throw ScryfallError.rateLimited }
        guard (200..<300).contains(status) else { throw ScryfallError.http(status, path) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func cachedCard(_ path: String) async throws -> ScryCard? {
        if let hit = cache[path] { return hit }
        let card = try await request(path, as: ScryCard.self)
        cache[path] = card
        return card
    }

    private static func enc(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? s
    }

    public func cardBySetNumber(_ set: String, _ number: String) async throws -> ScryCard? {
        try await cachedCard("/cards/\(Self.enc(set.lowercased()))/\(Self.enc(number))")
    }

    public func cardById(_ id: String) async throws -> ScryCard? {
        try await cachedCard("/cards/\(Self.enc(id))")
    }

    public func cardNamedFuzzy(_ name: String, set: String?) async throws -> ScryCard? {
        var q = "fuzzy=\(Self.enc(name))"
        if let set { q += "&set=\(Self.enc(set))" }
        return try await cachedCard("/cards/named?\(q)")
    }

    struct List<T: Decodable>: Decodable {
        let data: [T]
    }

    public func printsOf(_ name: String) async throws -> [ScryCard] {
        let q = "q=\(Self.enc("!\"\(name)\" game:paper"))&unique=prints&order=released&dir=desc"
        return try await request("/cards/search?\(q)", as: List<ScryCard>.self)?.data ?? []
    }

    /// Resolves identifiers 75 per request (`{"id"}`, `{"set","collector_number"}`, `{"name"[, "set"]}`).
    public func cardsByIdentifiers(_ idents: [[String: String]], progress: (@Sendable (Int) -> Void)? = nil) async throws -> [ScryCard] {
        var out: [ScryCard] = []
        var i = 0
        while i < idents.count {
            let chunk = Array(idents[i..<min(idents.count, i + 75)])
            let body = try JSONSerialization.data(withJSONObject: ["identifiers": chunk])
            out += try await request("/cards/collection", body: body, as: List<ScryCard>.self)?.data ?? []
            i += 75
            progress?(min(idents.count, i))
        }
        return out
    }

    public func cardsByIds(_ ids: [String]) async throws -> [ScryCard] {
        try await cardsByIdentifiers(ids.map { ["id": $0] })
    }

    private struct SetsCache: Codable {
        let ts: Date
        let codes: [String]
    }

    private static let setsKey = "cardfall.sets.v1"

    /// Known set codes, cached for a day (used to correct OCR'd set codes).
    public func knownSetCodes() async -> Set<String> {
        if let sets { return sets }
        let cached = defaults.data(forKey: Self.setsKey).flatMap { try? JSONDecoder().decode(SetsCache.self, from: $0) }
        if let cached, Date().timeIntervalSince(cached.ts) < 86_400 {
            sets = Set(cached.codes)
            return sets!
        }
        struct SetRow: Decodable { let code: String }
        do {
            let codes = try await request("/sets", as: List<SetRow>.self)?.data.map { $0.code.lowercased() } ?? []
            if !codes.isEmpty {
                defaults.set(try? JSONEncoder().encode(SetsCache(ts: Date(), codes: codes)), forKey: Self.setsKey)
                sets = Set(codes)
                return sets!
            }
        } catch {}
        return Set(cached?.codes ?? [])
    }
}
