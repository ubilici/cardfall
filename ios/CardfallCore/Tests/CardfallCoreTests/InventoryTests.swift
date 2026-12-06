import XCTest
@testable import CardfallCore

func makeItem(key: String = "k", name: String = "Llanowar Elves", finish: Finish = .nonfoil, condition: Condition = .NM, copies: [Copy] = [],
              addedAt: String = "2026-12-01T10:00:00Z", prices: SitePrices = SitePrices(cardmarket: 0.1, tcgplayer: 0.25, cardkingdom: nil),
              ckBuylist: Double? = nil, releasedAt: String? = nil, pricesUpdatedAt: String? = nil) -> InventoryItem {
    InventoryItem(key: key, scryfallId: "sid", name: name, set: "dom", setName: "Dominaria", number: "168", rarity: "common", colors: ["G"],
                  typeLine: "Creature — Elf Druid", finish: finish, condition: condition, copies: copies, addedAt: addedAt, updatedAt: addedAt,
                  prices: prices, ckBuylist: ckBuylist, pricesUpdatedAt: pricesUpdatedAt, releasedAt: releasedAt)
}

func makeCopies(_ s: CopyStatus...) -> [Copy] {
    s.enumerated().map { Copy(id: String($0.offset), status: $0.element, addedAt: "x") }
}

final class InventoryTests: XCTestCase {
    func testTotals() {
        let a = makeItem(copies: makeCopies(.keep, .sale, .sale, .deck))
        let b = makeItem(key: "b", name: "Ragavan", copies: makeCopies(.sale), prices: SitePrices(cardmarket: 50, tcgplayer: 60, cardkingdom: 70))
        let t = totals([a, b])
        let (cm, tcg, ck) = (t[0], t[1], t[2])
        XCTAssertEqual(cm.currency, .EUR)
        XCTAssertEqual(cm.total, 50.4, accuracy: 1e-9)
        XCTAssertEqual(cm.forSale, 50.2, accuracy: 1e-9)
        XCTAssertEqual(cm.keep, 0.1, accuracy: 1e-9)
        XCTAssertEqual(tcg.total, 61, accuracy: 1e-9)
        XCTAssertEqual(ck.total, 70)
        XCTAssertEqual(ck.unpriced, 4)
        XCTAssertEqual(tcg.top.first?.item.name, "Ragavan")
    }

    func testFilters() {
        let i = makeItem(copies: makeCopies(.keep))
        XCTAssertTrue(matches(i, InventoryFilter(text: "llano")))
        XCTAssertFalse(matches(i, InventoryFilter(colors: ["U"])))
        XCTAssertTrue(matches(i, InventoryFilter(colors: ["G", "U"])))
        XCTAssertFalse(matches(i, InventoryFilter(colors: ["C"])))
        XCTAssertFalse(matches(i, InventoryFilter(status: .sale)))
        XCTAssertTrue(matches(i, InventoryFilter(priceSite: .tcgplayer, minPrice: 0.2)))
        XCTAssertFalse(matches(i, InventoryFilter(priceSite: .cardmarket, minPrice: 0.2)))
        XCTAssertFalse(matches(i, InventoryFilter(priceSite: .cardkingdom, minPrice: 1)))
    }

    func testCsvEscaping() {
        XCTAssertEqual(toCsv(["a"], [["x, \"y\""]]), "a\r\n\"x, \"\"y\"\"\"\r\n")
    }

    func testMoxfieldExport() {
        let csv = collectionCsv([makeItem(finish: .foil, copies: makeCopies(.keep, .sale))], .moxfield)
        XCTAssertEqual(csv.components(separatedBy: "\r\n")[1], "2,1,Llanowar Elves,dom,Near Mint,English,foil,168")
    }

    func testForSaleOnly() {
        let csv = collectionCsv([makeItem(copies: makeCopies(.keep, .sale)), makeItem(copies: makeCopies(.keep))], .manabox, filter: { $0 == .sale })
        let lines = csv.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\r\n")
        XCTAssertEqual(lines.count, 2)
        XCTAssertTrue(lines[1].contains(",1,sid,near_mint,en"))
    }

    func testForSaleGroups() {
        let c = [Copy(id: "1", status: .sale, askPrice: 2, askCurrency: .EUR, addedAt: "x"), Copy(id: "2", status: .sale, askPrice: 2, askCurrency: .EUR, addedAt: "x"),
                 Copy(id: "3", status: .sale, askPrice: 3, askCurrency: .USD, addedAt: "x")]
        let lines = forSaleCsv([makeItem(copies: c)]).trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\r\n")
        XCTAssertEqual(lines.count, 3)
        XCTAssertTrue(lines[1].hasPrefix("2,Llanowar Elves,DOM"))
        XCTAssertTrue(lines[1].contains("2.00,EUR,0.10,0.25,,,sid"))
    }

    func testPriceSources() {
        let a = makeItem(key: "a", name: "A", copies: makeCopies(.keep), prices: SitePrices(cardmarket: 5, tcgplayer: 1, cardkingdom: 9))
        XCTAssertEqual(totals([a], sites: [.cardmarket, .cardkingdom]).map(\.site), [.cardmarket, .cardkingdom])
        XCTAssertEqual(a.headlinePrice()?.value, 1)
        XCTAssertEqual(a.headlinePrice([.cardkingdom, .cardmarket])?.currency, .EUR)
        XCTAssertEqual(a.headlinePrice([.cardkingdom])?.value, 9)
        XCTAssertNil(SitePrices(cardkingdom: 4).headline([.tcgplayer]))
        let sale = makeItem(copies: makeCopies(.sale), prices: SitePrices(cardmarket: 0.1, tcgplayer: 0.25, cardkingdom: 0.3), ckBuylist: 0.05)
        let lines = forSaleCsv([sale], sites: [.tcgplayer]).trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\r\n")
        XCTAssertEqual(lines[0], "Quantity,Name,Set,Set Name,Collector Number,Finish,Condition,Asking Price,Asking Currency,TCGplayer USD,Scryfall ID")
        XCTAssertTrue(lines[1].hasSuffix(",,,0.25,sid"))
        XCTAssertTrue(forSaleCsv([sale]).contains("Cardmarket EUR,TCGplayer USD,Card Kingdom USD,Card Kingdom Buylist USD,Scryfall ID"))
        var s = Settings()
        XCTAssertEqual(s.priceSites, Site.allCases)
        s.sites = [.cardkingdom, .cardmarket]
        XCTAssertEqual(s.priceSites, [.cardmarket, .cardkingdom])
        s.sites = []
        XCTAssertEqual(s.priceSites, Site.allCases)
        // Round trip, and a web backup's settings carry the choice.
        let web = try? JSONDecoder().decode(Settings.self, from: Data(#"{"sites":["tcgplayer"]}"#.utf8))
        XCTAssertEqual(web?.priceSites, [.tcgplayer])
        let old = try? JSONDecoder().decode(Settings.self, from: Data("{}".utf8))
        XCTAssertEqual(old?.priceSites, Site.allCases)
    }

    func testMerge() {
        let a = makeItem(key: "a", copies: makeCopies(.keep, .sale))
        let incomingA = makeItem(key: "a", copies: makeCopies(.keep, .sale) + [Copy(id: "x", status: .deck, addedAt: "x")])
        let b = makeItem(key: "b", name: "Sol Ring", copies: makeCopies(.keep))
        let out = mergeItems([a], [incomingA, b])
        XCTAssertEqual(out.first { $0.key == "a" }!.copies.map(\.id), ["0", "1", "x"])
        XCTAssertEqual(out.first { $0.key == "b" }!.copies.count, 1)
        XCTAssertEqual(a.copies.count, 2)
    }

    func testBuylistTotals() {
        let a = makeItem(copies: makeCopies(.keep, .sale, .sale), ckBuylist: 0.05)
        let b = makeItem(key: "b", copies: makeCopies(.sale, .deck), ckBuylist: 30)
        let c = makeItem(key: "c", copies: makeCopies(.sale))
        let t = buylistTotals([a, b, c])
        XCTAssertTrue(t.priced)
        XCTAssertEqual(t.total, 60.15, accuracy: 1e-9)
        XCTAssertEqual(t.forSale, 30.1, accuracy: 1e-9)
        XCTAssertEqual(t.keep, 0.05, accuracy: 1e-9)
        XCTAssertEqual(t.inDeck, 30)
        XCTAssertFalse(buylistTotals([c]).priced)
    }

    func testSort() {
        let a = makeItem(key: "a", name: "Alpha", addedAt: "2026-11-01T00:00:00Z", prices: SitePrices(cardmarket: 1, tcgplayer: 5), releasedAt: "1993-08-05")
        let b = makeItem(key: "b", name: "Bravo", copies: [Copy(id: "1", status: .keep, addedAt: "2026-12-02T00:00:00Z")], addedAt: "2026-10-01T00:00:00Z",
                         prices: SitePrices(cardmarket: 20), releasedAt: "2024-02-09")
        let c = makeItem(key: "c", name: "Charlie", addedAt: "2026-11-15T00:00:00Z", prices: SitePrices(cardkingdom: 3))
        let keys = { (k: SortKey) in sortItems([a, b, c], k).map(\.key).joined() }
        XCTAssertEqual(keys(.addedDesc), "bca")
        XCTAssertEqual(keys(.addedAsc), "acb")
        XCTAssertEqual(keys(.priceDesc), "bac")
        XCTAssertEqual(keys(.priceAsc), "cab")
        // Card Kingdom off (Settings → Price sources): Charlie has no price and goes last either way.
        let noCk = { (k: SortKey) in sortItems([a, b, c], k, sites: [.cardmarket, .tcgplayer]).map(\.key).joined() }
        XCTAssertEqual(noCk(.priceDesc), "bac")
        XCTAssertEqual(noCk(.priceAsc), "abc")
        XCTAssertEqual(keys(.releaseDesc), "bac")
        XCTAssertEqual(keys(.releaseAsc), "abc")
        XCTAssertEqual(sortItems([c, a, b], .name).map(\.key), ["a", "b", "c"])
    }

    func testInventoryOperations() {
        var inv = Inventory()
        let card = ScryCard(id: "id1", name: "Sol Ring", set: "cmm", collectorNumber: "410", finishes: ["nonfoil", "foil"],
                            prices: ScryPrices(usd: "1.50", usdFoil: "4.00", eur: "1.20"), releasedAt: "2023-08-04")
        let h1 = inv.addCopy(card, finish: .nonfoil, daily: RowPrices(cardkingdom: 1.99, ckBuylist: 0.8))
        inv.addCopy(card, finish: .nonfoil, status: .sale)
        XCTAssertEqual(inv.copyCount, 2)
        let item = inv[h1.key]!
        XCTAssertEqual(item.prices, SitePrices(cardmarket: 1.2, tcgplayer: 1.5, cardkingdom: 1.99))
        XCTAssertEqual(item.ckBuylist, 0.8)
        XCTAssertEqual(item.statusCount(.sale), 1)
        // Condition change moves the copies to another entry.
        let k2 = inv.setCondition(h1.key, .LP)
        XCTAssertNil(inv[h1.key])
        XCTAssertEqual(inv[k2]?.copies.count, 2)
        XCTAssertEqual(inv.findCopy(h1.copyId)?.key, k2)
        // Finish change clears prices until the next refresh.
        let k3 = inv.setFinish(k2, .foil)
        XCTAssertEqual(inv[k3]?.prices, SitePrices())
        inv.removeCopy(k3, h1.copyId)
        XCTAssertEqual(inv.copyCount, 1)
        inv.updatePrices("id1") { f in ItemPrices(prices: scryfallPrices(card, f)) }
        XCTAssertEqual(inv[k3]?.prices.tcgplayer, 4)
        inv.removeCopy(k3, inv[k3]!.copies[0].id)
        XCTAssertEqual(inv.items.count, 0)
    }

    func testStaleIds() {
        let now = Date()
        var fresh = makeItem(key: "f", copies: makeCopies(.keep), releasedAt: "2020-01-01", pricesUpdatedAt: isoString(now.addingTimeInterval(-3600)))
        fresh.links = StoreLinks()
        var old = makeItem(key: "o", copies: makeCopies(.keep), releasedAt: "2020-01-01", pricesUpdatedAt: isoString(now.addingTimeInterval(-90_000)))
        old.scryfallId = "old"
        let inv = Inventory([fresh, old])
        XCTAssertEqual(inv.staleIds(now: now), ["old"])
        XCTAssertEqual(Set(inv.staleIds(now: now, force: true)), ["old", "sid"])
        // Items without store links (added before the Go buttons) are refreshed once through Scryfall.
        fresh.links = nil
        XCTAssertEqual(Set(Inventory([fresh]).staleIds(now: now)), ["sid"])
        XCTAssertTrue(Inventory([fresh]).needsScryfall("sid", inExtract: true))
    }
}

final class ImportTests: XCTestCase {
    func testParseCsv() {
        XCTAssertEqual(parseCsv("\u{FEFF}a,b\r\n\"x, \"\"y\"\"\",\"multi\nline\"\r\n"), [["a", "b"], ["x, \"y\"", "multi\nline"]])
    }

    func testMoxfield() throws {
        let csv = """
        "Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number","Alter","Proxy","Purchase Price"
        "3","1","Llanowar Elves","dom","Near Mint","English","","","2026-01-01","168","False","False",""
        "1","0","Ragavan, Nimble Pilferer","mh2","Lightly Played","English","foil","","2026-01-01","138","False","False",""
        """
        let rows = try rowsFromCsv(csv).rows
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0].qty, 3)
        XCTAssertEqual(rows[0].forSale, 1)
        XCTAssertEqual(rows[0].name, "Llanowar Elves")
        XCTAssertEqual(rows[0].set, "dom")
        XCTAssertEqual(rows[0].number, "168")
        XCTAssertEqual(rows[0].finish, .nonfoil)
        XCTAssertEqual(rows[0].condition, .NM)
        XCTAssertEqual(rows[1].name, "Ragavan, Nimble Pilferer")
        XCTAssertEqual(rows[1].finish, .foil)
        XCTAssertEqual(rows[1].condition, .LP)
    }

    func testManaBox() throws {
        let csv = """
        Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency
        Sol Ring,CMM,Commander Masters,410,etched,uncommon,2,123,8C6E8AB8-0D2A-4A07-8C2B-1A2B3C4D5E6F,0.5,false,false,moderately_played,en,EUR
        """
        let r = try rowsFromCsv(csv).rows[0]
        XCTAssertEqual(r.qty, 2)
        XCTAssertEqual(r.scryfallId, "8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f")
        XCTAssertEqual(r.finish, .etched)
        XCTAssertEqual(r.condition, .MP)
        XCTAssertEqual(r.set, "cmm")
        XCTAssertEqual(identifierFor(r), ["id": "8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f"])
    }

    func testRoundTrip() throws {
        let item = InventoryItem(key: "k", scryfallId: "8c6e8ab8-0d2a-4a07-8c2b-1a2b3c4d5e6f", name: "Sol Ring", set: "cmm", setName: "Commander Masters",
                                 number: "410", rarity: "uncommon", finish: .foil, condition: .HP,
                                 copies: [Copy(id: "1", status: .keep, addedAt: "x"), Copy(id: "2", status: .sale, addedAt: "x")], addedAt: "2026-01-01T00:00:00Z")
        for f in CsvFormat.allCases {
            let r = try rowsFromCsv(collectionCsv([item], f)).rows[0]
            XCTAssertEqual(r.qty, 2, f.name)
            XCTAssertEqual(r.name, "Sol Ring", f.name)
            XCTAssertEqual(r.set, "cmm", f.name)
            XCTAssertEqual(r.number, "410", f.name)
            XCTAssertEqual(r.finish, .foil, f.name)
            XCTAssertEqual(r.condition, .HP, f.name)
        }
    }

    func testSkipsAndRejects() throws {
        XCTAssertEqual(try rowsFromCsv("Count,Name\n0,Foo\n2,Bar\n,").rows.map(\.name), ["Bar"])
        XCTAssertThrowsError(try rowsFromCsv("a,b\n1,2"))
    }

    func testNormalisers() {
        XCTAssertEqual(["", "normal", "false", "foil", "Foil", "true", "etched", "Etched Foil"].map(parseFinish),
                       [.nonfoil, .nonfoil, .nonfoil, .foil, .foil, .foil, .etched, .etched])
        XCTAssertEqual(["Near Mint", "near_mint", "EX", "Good", "Played", "Damaged", "weird"].map(parseCondition), [.NM, .NM, .LP, .MP, .HP, .DMG, .NM])
    }

    func testMatchCard() {
        let cards = [ScryCard(id: "a", name: "Delver of Secrets // Insectile Aberration", set: "isd", collectorNumber: "51")]
        XCTAssertEqual(matchCard(["set": "ISD", "collector_number": "51"], cards)?.id, "a")
        XCTAssertEqual(matchCard(["name": "Delver of Secrets"], cards)?.id, "a")
        XCTAssertNil(matchCard(["name": "Delver of Secrets", "set": "m12"], cards))
    }
}

final class BackupTests: XCTestCase {
    /// The scan mode decodes from the web app's settings; old settings without it stay in Card drop.
    func testScanModeSetting() throws {
        let free = try JSONDecoder().decode(Settings.self, from: Data(#"{"scanMode":"free","sound":false}"#.utf8))
        XCTAssertEqual(free.scanMode, .free)
        XCTAssertFalse(free.sound)
        let old = try JSONDecoder().decode(Settings.self, from: Data(#"{"advanced":true}"#.utf8))
        XCTAssertEqual(old.scanMode, .drop)
        let odd = try JSONDecoder().decode(Settings.self, from: Data(#"{"scanMode":"sideways"}"#.utf8))
        XCTAssertEqual(odd.scanMode, .drop)
        let back = try JSONDecoder().decode(Settings.self, from: JSONEncoder().encode(free))
        XCTAssertEqual(back, free)
    }

    /// A backup written by the web app restores here (inventory + shared settings; the web calibration is ignored).
    func testWebBackup() throws {
        let json = """
        {"app":"cardfall","kind":"backup","version":1,"exportedAt":"2026-12-01T00:00:00.000Z",
         "inventory":[{"key":"sid|foil|NM","scryfallId":"sid","name":"Llanowar Elves","set":"dom","setName":"Dominaria","number":"168",
           "rarity":"common","colors":["G"],"typeLine":"Creature","finish":"foil","condition":"NM",
           "copies":[{"id":"c1","status":"sale","askPrice":2.5,"askCurrency":"EUR","addedAt":"2026-12-01T00:00:00.000Z"}],
           "addedAt":"2026-12-01T00:00:00.000Z","updatedAt":"2026-12-01T00:00:00.000Z","prices":{"cardmarket":0.2,"tcgplayer":null,"cardkingdom":null}}],
         "settings":{"resolution":1080,"sensitivity":"high","stableMs":400,"reviewMs":2000,"showDebug":true,"advanced":true,
           "defaultStatus":"sale","defaultCondition":"LP","detectFoil":false,"sound":false,"volume":0.5},
         "calibration":{"version":1,"corners":[{"x":0.1,"y":0.1},{"x":0.9,"y":0.1},{"x":0.9,"y":0.9},{"x":0.1,"y":0.9}],"videoW":1920,"videoH":1080,
           "collectorRoi":{"u0":0.035,"v0":0.912,"u1":0.5,"v1":0.985},"titleRoi":{"u0":0.07,"v0":0.045,"u1":0.74,"v1":0.105},"savedAt":"x"}}
        """
        let b = try parseBackup(Data(json.utf8))
        XCTAssertEqual(b.inventory.count, 1)
        XCTAssertEqual(b.inventory[0].copies[0].askPrice, 2.5)
        XCTAssertEqual(b.inventory[0].prices.cardmarket, 0.2)
        XCTAssertNil(b.calibration)
        let s = restoredSettings(current: Settings(), backup: b.settings)
        XCTAssertEqual(s.sensitivity, .high)
        XCTAssertEqual(s.defaultStatus, .sale)
        XCTAssertEqual(s.defaultCondition, .LP)
        XCTAssertEqual(s.detectFoil, false)
        XCTAssertEqual(s.resolution, Settings().resolution, "camera choices stay device-specific")
    }

    func testRoundTripAndRejects() throws {
        let item = makeItem(copies: makeCopies(.keep, .deck))
        let cal = Calibration(corners: [Point(x: 0, y: 0), Point(x: 1, y: 0), Point(x: 1, y: 1), Point(x: 0, y: 1)], videoW: 3840, videoH: 2160)
        let data = try encodeBackup(BackupFile(inventory: [item], settings: Settings(), calibration: cal))
        let b = try parseBackup(data)
        XCTAssertEqual(b.inventory, [item])
        XCTAssertEqual(b.calibration, cal)
        // Explicit nulls in prices, like the web app writes them.
        XCTAssertTrue(String(decoding: data, as: UTF8.self).contains("\"cardkingdom\":null"))
        XCTAssertThrowsError(try parseBackup(Data("{\"app\":\"other\"}".utf8)))
        XCTAssertThrowsError(try parseBackup(Data("{\"app\":\"cardfall\",\"kind\":\"backup\",\"version\":2,\"inventory\":[]}".utf8)))
    }

    /// The whole restore path as the app runs it: back up, write the file, read it back, then replace or merge.
    func testRestoreReplaceAndMerge() throws {
        let elves = makeItem(key: "elves", copies: makeCopies(.keep, .sale))
        let bolt = makeItem(key: "bolt", name: "Lightning Bolt", copies: makeCopies(.keep))
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("cardfall-backup-test.json")
        try encodeBackup(BackupFile(inventory: [elves, bolt], settings: Settings(), calibration: nil)).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let b = try parseBackup(Data(contentsOf: url))

        // Replace: the inventory becomes the backup.
        var inv = Inventory([makeItem(key: "other", name: "Ragavan", copies: makeCopies(.sale))])
        inv.importItems(b.inventory, replace: true)
        XCTAssertEqual(Set(inv.items.map(\.key)), ["elves", "bolt"])
        XCTAssertEqual(inv.copyCount, 3)

        // Merge: the backup's copies join what is there.
        var merged = Inventory([makeItem(key: "elves", copies: [Copy(id: "mine", status: .deck, addedAt: "x")]),
                                 makeItem(key: "other", name: "Ragavan", copies: makeCopies(.sale))])
        merged.importItems(b.inventory, replace: false)
        XCTAssertEqual(Set(merged.items.map(\.key)), ["elves", "bolt", "other"])
        XCTAssertEqual(merged.copyCount, 5)

        // A backup is not a CSV and a CSV is not a backup (the picker must hand each file to the right reader).
        XCTAssertThrowsError(try parseBackup(Data("Count,Name\n1,Llanowar Elves\n".utf8)))
    }

    /// Restore / import errors say why, and spot a file picked from the wrong menu entry.
    func testReadableErrorsAndFileKinds() throws {
        let bad = #"{"app":"cardfall","kind":"backup","version":1,"inventory":[{"key":"k"}]}"#
        XCTAssertThrowsError(try parseBackup(Data(bad.utf8))) { e in
            XCTAssertTrue((e as? BackupError)?.message.contains("(at inventory[0].") == true, "\(e)")
        }
        XCTAssertThrowsError(try parseBackup(Data("not json".utf8))) { e in
            XCTAssertEqual((e as? BackupError)?.message, "Not a Cardfall backup file.")
        }
        let backup = try encodeBackup(BackupFile(inventory: [], settings: nil, calibration: nil))
        XCTAssertEqual(pickedFileKind(backup), .backup)
        XCTAssertEqual(pickedFileKind(Data("\u{FEFF}Count,Name,Edition\r\n1,Llanowar Elves,dom\r\n".utf8)), .csv)
        XCTAssertEqual(pickedFileKind(Data(#"{"hello":1}"#.utf8)), .json)
        XCTAssertEqual(pickedFileKind(Data("just some words".utf8)), .other)
    }
}
