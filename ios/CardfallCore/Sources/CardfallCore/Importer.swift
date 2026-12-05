import Foundation

// Network side of CSV import and the daily price refresh: resolves cards with Scryfall and the daily price
// extract; the app applies the results to its inventory. Port of src/importer.ts runImport and
// src/prices.ts refreshInventoryPrices.

public struct ResolvedImport: Sendable {
    public var card: ScryCard
    public var finish: Finish
    public var condition: Condition
    public var qty: Int
    public var forSale: Int
    public var daily: RowPrices
}

public struct ImportResolution: Sendable {
    public var resolved: [ResolvedImport] = []
    public var notFound: [ImportRow] = []

    public var copies: Int { resolved.reduce(0) { $0 + $1.qty } }
}

/// Resolves import rows with Scryfall `/cards/collection` (identical identifiers cost one lookup).
public func resolveImport(_ rows: [ImportRow], client: ScryfallClient, ck: DailyPrices,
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
        out.resolved.append(ResolvedImport(card: card, finish: finish, condition: r.condition, qty: r.qty, forSale: r.forSale, daily: prices))
    }
    return out
}

public struct PriceUpdate: Sendable {
    public var id: String
    /// Today's row in the daily extract (nil = not in it).
    public var row: PriceRow?
    /// Scryfall card, fetched only when the extract lacks the printing or an item needs its release date / links.
    public var card: ScryCard?

    public init(id: String, row: PriceRow?, card: ScryCard?) {
        self.id = id
        self.row = row
        self.card = card
    }

    /// Prices for an item of this printing in a finish: the extract first, Scryfall for what it lacks.
    public func prices(_ f: Finish) -> ItemPrices {
        let p = RowPrices(row, f)
        let s = card.map { scryfallPrices($0, f) } ?? SitePrices()
        return ItemPrices(
            prices: SitePrices(cardmarket: p.cardmarket ?? s.cardmarket, tcgplayer: p.tcgplayer ?? s.tcgplayer, cardkingdom: p.cardkingdom),
            ckBuylist: p.ckBuylist,
            // The 7-day change only makes sense against today's extract price.
            tcg7: p.tcgplayer != nil ? p.tcg7 : nil
        )
    }
}

/// Fresh prices for printings from the daily extract; Scryfall (75 per request) only for `needsScryfall`.
public func fetchPriceUpdates(
    _ ids: [String], client: ScryfallClient, daily: DailyPrices, needsScryfall: (String, Bool) -> Bool
) async throws -> [PriceUpdate] {
    guard !ids.isEmpty else { return [] }
    var rows: [String: PriceRow] = [:]
    for id in ids { if let r = await daily.row(id) { rows[id] = r } }
    let ask = ids.filter { needsScryfall($0, rows[$0] != nil) }
    var cards: [String: ScryCard] = [:]
    if !ask.isEmpty { for c in try await client.cardsByIds(ask) { cards[c.id] = c } }
    return ids.compactMap { id in
        rows[id] == nil && cards[id] == nil ? nil : PriceUpdate(id: id, row: rows[id], card: cards[id])
    }
}
