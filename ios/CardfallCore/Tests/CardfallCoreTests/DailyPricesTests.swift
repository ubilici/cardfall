import XCTest
@testable import CardfallCore

final class DailyPricesTests: XCTestCase {
    func testRowPrices() throws {
        let json = #"{"c":[1.2,3.5],"t":[1.4],"k":[null,4.99],"b":[0.5],"t7":[1.1],"u":["aa11","bb22"]}"#
        let row = try JSONDecoder().decode(PriceRow.self, from: Data(json.utf8))
        let p = RowPrices(row, .nonfoil)
        XCTAssertEqual(p.cardmarket, 1.2)
        XCTAssertEqual(p.tcgplayer, 1.4)
        XCTAssertNil(p.cardkingdom)
        XCTAssertEqual(p.ckBuylist, 0.5)
        XCTAssertEqual(p.tcg7, 1.1)
        XCTAssertEqual(p.ckLink, "https://mtgjson.com/links/aa11")
        XCTAssertEqual(RowPrices(row, .foil).ck, CkPrice(retail: 4.99, buylist: nil, link: "https://mtgjson.com/links/bb22"))
        XCTAssertNil(RowPrices(nil, .etched).tcgplayer)
        XCTAssertEqual(storeSearchLink(.cardkingdom, "Sol Ring"), "https://www.cardkingdom.com/catalog/search?search=header&filter%5Bname%5D=Sol%20Ring")
    }

    func testHistoryShard() throws {
        XCTAssertEqual(decodeDeltas([nil, 120, 0, nil, 5, -26]), [nil, 120, 120, nil, 125, 99])
        let json = #"{"from":"2026-12-01","days":4,"cards":{"x":{"t":[[100,10,0,-5]],"c":[null,[50,0,0,0]]}}}"#
        let shard = try JSONDecoder().decode(HistoryShard.self, from: Data(json.utf8))
        let h = try XCTUnwrap(shard.history("x", .nonfoil))
        XCTAssertEqual(h.series[.tcgplayer]?.compactMap { $0 }, [1, 1.1, 1.1, 1.05])
        XCTAssertNil(h.series[.cardmarket])
        XCTAssertEqual(shard.history("x", .foil)?.series[.cardmarket]?.compactMap { $0 }, [0.5, 0.5, 0.5, 0.5])
        XCTAssertNil(shard.history("y", .nonfoil))
    }

    func testHistoryWindow() throws {
        let h = PriceHistory(from: "2026-12-01", days: 5, series: [.tcgplayer: [2, nil, 3, 2.5, 4]])
        let w = try XCTUnwrap(HistoryWindow(h, site: .tcgplayer, days: 3))
        XCTAssertEqual(w.from, "2026-12-03")
        XCTAssertEqual(w.values, [3, 2.5, 4])
        XCTAssertEqual(w.change, 1)
        XCTAssertEqual(w.low, 2.5)
        XCTAssertEqual(w.high, 4)
        XCTAssertEqual(HistoryWindow(h, site: .tcgplayer, days: 90)?.change, 2)
        XCTAssertNil(HistoryWindow(h, site: .cardmarket, days: 7))
        XCTAssertEqual(addDays("2026-12-05", -89), "2026-09-07")
    }

    func testPriceUpdatePrefersTheExtract() {
        let card = ScryCard(id: "id1", name: "Sol Ring", set: "cmm", collectorNumber: "410", prices: ScryPrices(usd: "1.50", eur: "1.20"))
        let u = PriceUpdate(id: "id1", row: PriceRow(t: [1.4], k: [2], b: [0.9], t7: [1.2]), card: card)
        XCTAssertEqual(u.prices(.nonfoil), ItemPrices(prices: SitePrices(cardmarket: 1.2, tcgplayer: 1.4, cardkingdom: 2), ckBuylist: 0.9, tcg7: 1.2))
        // Without today's TCGplayer price in the extract there is no 7-day change.
        let v = PriceUpdate(id: "id1", row: PriceRow(k: [2], t7: [1.2]), card: card)
        XCTAssertNil(v.prices(.nonfoil).tcg7)
        XCTAssertEqual(v.prices(.nonfoil).prices.tcgplayer, 1.5)
    }

    func testMoversAndValueChange() {
        func item(_ name: String, _ now: Double?, _ then: Double?, copies: Int = 1) -> InventoryItem {
            var i = makeItem(key: name, name: name, copies: (0..<copies).map { _ in Copy(status: .keep) },
                             prices: SitePrices(tcgplayer: now))
            i.tcg7 = then
            return i
        }
        let list = [item("big", 12, 10), item("cheap", 0.3, 0.2, copies: 2), item("down", 5, 6.5), item("flat", 1, 1), item("new", 3, nil)]
        XCTAssertEqual(movers(list, up: true).map(\.item.name), ["big", "cheap"])
        XCTAssertEqual(movers(list, up: true).map(\.change), [2, 0.1])
        let down = movers(list, up: false)
        XCTAssertEqual(down.map(\.item.name), ["down"])
        XCTAssertEqual(down[0].pct, -1.5 / 6.5, accuracy: 1e-9)
        let v = try? XCTUnwrap(valueChange(list))
        XCTAssertEqual(v?.value ?? 0, 18.6, accuracy: 1e-9)
        XCTAssertEqual(v?.change, 0.7)
        XCTAssertNil(valueChange([item("new", 3, nil)]))
    }

    func testItemJsonKeepsLinksAndTcg7() throws {
        var i = makeItem(copies: makeCopies(.keep))
        i.tcg7 = 0.2
        i.links = StoreLinks(cardmarket: "https://cm.example/x", tcgplayer: nil)
        let back = try JSONDecoder().decode(InventoryItem.self, from: JSONEncoder().encode(i))
        XCTAssertEqual(back.tcg7, 0.2)
        XCTAssertEqual(back.links, i.links)
    }
}

final class NewCopyPricesTests: XCTestCase {
    func testExtractFirstThenScryfall() {
        let card = ScryCard(id: "id1", name: "Sol Ring", set: "cmm", collectorNumber: "410", prices: ScryPrices(usd: "0.25", usdFoil: "1.00", eur: "0.12", eurFoil: "0.90"))
        let d = RowPrices(cardmarket: 0.15, cardkingdom: 0.35, ckBuylist: 0.05, tcg7: 0.2)
        XCTAssertEqual(newItemPrices(card, .nonfoil, d),
                       ItemPrices(prices: SitePrices(cardmarket: 0.15, tcgplayer: 0.25, cardkingdom: 0.35), ckBuylist: 0.05, tcg7: nil))
        XCTAssertEqual(newItemPrices(card, .foil, nil), ItemPrices(prices: SitePrices(cardmarket: 0.9, tcgplayer: 1, cardkingdom: nil)))
    }

    func testCleanCardmarketLink() {
        XCTAssertEqual(cleanCardmarketLink("https://www.cardmarket.com/en/Magic/Products?idProduct=812345&referrer=scryfall&utm_campaign=card_prices&utm_medium=text&utm_source=scryfall"),
                       "https://www.cardmarket.com/en/Magic/Products?idProduct=812345")
        XCTAssertEqual(cleanCardmarketLink("https://www.cardmarket.com/en/Magic/Products/Singles/Dominaria/Llanowar-Elves?referrer=scryfall"),
                       "https://www.cardmarket.com/en/Magic/Products/Singles/Dominaria/Llanowar-Elves")
        XCTAssertEqual(cleanCardmarketLink("https://www.cardmarket.com/en/Magic/Products/Search?searchString=Teferi's+Reproach&utm_source=scryfall"),
                       "https://www.cardmarket.com/en/Magic/Products/Search?searchString=Teferi%20s%20Reproach")
        XCTAssertEqual(storeSearchLink(.cardmarket, "Fire // Ice"), "https://www.cardmarket.com/en/Magic/Products/Search?searchString=Fire%20Ice")
        XCTAssertEqual(cleanCardmarketLink("https://www.tcgplayer.com/product/1?utm_source=scryfall"), "https://www.tcgplayer.com/product/1?utm_source=scryfall")
    }
}
