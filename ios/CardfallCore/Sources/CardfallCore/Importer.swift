import Foundation

// Network side of CSV import and the daily price refresh: resolves cards with Scryfall and Card Kingdom
// prices; the app applies the results to its inventory. Port of src/importer.ts runImport and
// src/prices.ts refreshInventoryPrices.

public struct ResolvedImport: Sendable {
    public var card: ScryCard
    public var finish: Finish
    public var condition: Condition
    public var qty: Int
    public var forSale: Int
    public var ck: CkPrice
}

public struct ImportResolution: Sendable {
    public var resolved: [ResolvedImport] = []
    public var notFound: [ImportRow] = []

    public var copies: Int { resolved.reduce(0) { $0 + $1.qty } }
}

/// Resolves import rows with Scryfall `/cards/collection` (identical identifiers cost one lookup).
public func resolveImport(_ rows: [ImportRow], client: ScryfallClient, ck: CardKingdomPrices,
                          progress: (@Sendable (Int, Int) -> Void)? = nil) async throws -> ImportResolution {
    let idents = rows.map(identifierFor)
    var seen = Set<[String: String]>()
    let uniqueIdents = idents.filter { seen.insert($0).inserted }
    let total = uniqueIdents.count
    let cards = try await client.cardsByIdentifiers(uniqueIdents) { done in progress?(done, total) }
    var out = ImportResolution()
    for (n, r) in rows.enumerated() {
        guard let card = matchCard(idents[n], cards) else {
            out.notFound.append(r)
            continue
        }
        let finish = importFinish(r.finish, card)
        let prices = await ck.prices(card.id, finish)
        out.resolved.append(ResolvedImport(card: card, finish: finish, condition: r.condition, qty: r.qty, forSale: r.forSale, ck: prices))
    }
    return out
}

public struct PriceUpdate: Sendable {
    public var card: ScryCard
    public var ck: [Finish: CkPrice]

    /// Prices for an item of this printing in a finish.
    public func prices(_ f: Finish) -> (SitePrices, Double?) {
        var p = scryfallPrices(card, f)
        p.cardkingdom = ck[f]?.retail
        return (p, ck[f]?.buylist)
    }
}

/// Fresh prices for printings (75 per Scryfall request) plus Card Kingdom retail/buylist per finish.
public func fetchPriceUpdates(_ ids: [String], client: ScryfallClient, ck: CardKingdomPrices) async throws -> [PriceUpdate] {
    guard !ids.isEmpty else { return [] }
    let cards = try await client.cardsByIds(ids)
    var out: [PriceUpdate] = []
    for card in cards {
        var m: [Finish: CkPrice] = [:]
        for f in Finish.allCases { m[f] = await ck.prices(card.id, f) }
        out.append(PriceUpdate(card: card, ck: m))
    }
    return out
}
