import XCTest
@testable import CardfallCore

final class ParseTests: XCTestCase {
    let SETS: Set<String> = ["dom", "mom", "m19", "woe", "sld", "one", "2x2", "ltr", "neo", "mh2", "plst", "otj", "blb"]

    func testClassicLayoutWithSlashTotal() {
        let p = parseCollectorText("123/280 R\nDOM • EN  Seb McKinnon", knownSets: SETS)
        XCTAssertEqual(p.collectorNumber, "123")
        XCTAssertEqual(p.printedTotal, 280)
        XCTAssertEqual(p.rarity, "R")
        XCTAssertEqual(p.setCandidates.first, "dom")
        XCTAssertEqual(p.lang, "EN")
        XCTAssertEqual(p.foil, false)
    }

    func testNewerLayoutLeadingZeros() {
        let p = parseCollectorText("0123 U\nWOE • EN Artist Name", knownSets: SETS)
        XCTAssertEqual(p.numberCandidates, ["123"])
        XCTAssertEqual(p.rarity, "U")
        XCTAssertEqual(p.setCandidates.first, "woe")
    }

    func testRarityFirst() {
        let p = parseCollectorText("R 0045\nOTJ • EN", knownSets: SETS)
        XCTAssertEqual(p.collectorNumber, "45")
        XCTAssertEqual(p.rarity, "R")
        XCTAssertEqual(p.setCandidates, ["otj"])
    }

    func testFoilStar() {
        let p = parseCollectorText("0201 M\nMOM ★ EN", knownSets: SETS)
        XCTAssertEqual(p.foil, true)
        XCTAssertEqual(p.setCandidates.first, "mom")
        let q = parseCollectorText("0201 M\nMOM * EN", knownSets: SETS)
        XCTAssertNil(q.foil)
    }

    func testOcrConfusions() {
        let p = parseCollectorText("O1O7 R\nD0M • EN", knownSets: SETS)
        XCTAssertEqual(p.collectorNumber, "107")
        XCTAssertEqual(p.setCandidates.first, "dom")
        let q = parseCollectorText("0034 C\nMI9 • EN", knownSets: SETS)
        XCTAssertTrue(q.setCandidates.contains("m19"))
    }

    func testSetCodesWithDigits() {
        let p = parseCollectorText("0312 R\n2X2 • EN", knownSets: SETS)
        XCTAssertEqual(p.setCandidates.first, "2x2")
        XCTAssertEqual(p.collectorNumber, "312")
    }

    func testGluedSeparator() {
        let p = parseCollectorText("0012 C\nNEO•EN", knownSets: SETS)
        XCTAssertEqual(p.setCandidates.first, "neo")
        XCTAssertEqual(p.foil, false)
    }

    func testBulletReadAsLetter() {
        let p = parseCollectorText("0012 C\nNEO e EN John Doe", knownSets: SETS)
        XCTAssertEqual(p.setCandidates.first, "neo")
        XCTAssertEqual(p.lang, "EN")
    }

    func testPromoSuffix() {
        let p = parseCollectorText("0123p R\nSLD • EN", knownSets: SETS)
        XCTAssertEqual(p.numberCandidates, ["123p", "123"])
        XCTAssertEqual(p.setCandidates.first, "sld")
    }

    func testArtistDigitsIgnored() {
        XCTAssertEqual(parseCollectorText("0077 U\nLTR • EN Artist 42", knownSets: SETS).collectorNumber, "77")
    }

    func testUnknownSetsRawCode() {
        let p = parseCollectorText("0005 C\nXYZ • DE")
        XCTAssertEqual(p.setCandidates, ["xyz"])
        XCTAssertEqual(p.lang, "DE")
    }

    func testGarbage() {
        let p = parseCollectorText("~~ ,, ..", knownSets: SETS)
        XCTAssertEqual(p.setCandidates, [])
        XCTAssertEqual(p.numberCandidates, [])
    }

    func testSetCodeVariants() {
        XCTAssertEqual(setCodeVariants("D0M").first, "D0M")
        XCTAssertTrue(setCodeVariants("D0M").contains("DOM"))
    }

    func testCleanTitle() {
        XCTAssertEqual(cleanTitle("Wrath of God 2W"), "Wrath of God")
        XCTAssertEqual(cleanTitle("~ Llanowar Elves ©\n"), "Llanowar Elves")
    }

    func testGluedSetLangArtist() {
        let p = parseCollectorText("0168C\nDOMENKevWalker", knownSets: SETS)
        XCTAssertEqual(p.collectorNumber, "168")
        XCTAssertEqual(p.rarity, "C")
        XCTAssertEqual(p.setCandidates.first, "dom")
        XCTAssertEqual(p.lang, "EN")
        XCTAssertTrue(parseCollectorText("0168C\nDONENKevWalker", knownSets: SETS).setCandidates.contains("dom"))
    }

    func testRealDropStandOutput() {
        let known: Set<String> = ["acr", "tle", "dom", "woe", "mom"]
        var p = parseCollectorText("w vswr                            -\nACR * 8 tie fonse", knownSets: known)
        XCTAssertEqual(p.setCandidates.first, "acr")
        XCTAssertEqual(p.numberCandidates, [])
        p = parseCollectorText("/ 0297                       h\n     ACR BN Ke Souss", knownSets: known)
        XCTAssertEqual(p.setCandidates.first, "acr")
        XCTAssertEqual(p.collectorNumber, "297")
        XCTAssertEqual(p.lang, "EN")
        p = parseCollectorText("a 0297                        N\nACR * 85 me Sons", knownSets: known)
        XCTAssertEqual(p.setCandidates.first, "acr")
        XCTAssertEqual(p.collectorNumber, "297")
        XCTAssertEqual(p.lang, "EN")
        XCTAssertNil(p.foil)
        XCTAssertEqual(parseCollectorText("ERAS", knownSets: known).setCandidates, [])
    }
}

final class NameCheckTests: XCTestCase {
    func testSubstringDistance() {
        XCTAssertEqual(substringDistance("elves", "xxelvesyy"), 0)
        XCTAssertEqual(substringDistance("elves", "xxelvxsyy"), 1)
    }

    func testSimilarity() {
        XCTAssertEqual(titleSimilarity("Llanowar Elves", ["Llanowar Elves"]), 1)
        XCTAssertGreaterThanOrEqual(titleSimilarity("Llan0war Elvcs", ["Llanowar Elves"]), NAME_MATCH)
        XCTAssertEqual(titleSimilarity("ee Llanowar Elves G", ["Llanowar Elves"]), 1)
        XCTAssertEqual(titleSimilarity("Llanowar", ["Llanowar Elves"]), 1)
        XCTAssertLessThan(titleSimilarity("Fyndhorn Elder", ["Llanowar Elves"]), NAME_MATCH)
        XCTAssertLessThan(titleSimilarity("Shivan Dragon", ["Llanowar Elves"]), NAME_MATCH)
        XCTAssertLessThan(titleSimilarity("SHARK", ["Teferi's Reproach"]), NAME_MATCH)
        XCTAssertEqual(titleSimilarity("Elves", ["Llanowar Elves"]), 1)
    }

    func testAccents() {
        XCTAssertEqual(titleSimilarity("Lim-Dul’s Vault", ["Lim-Dûl's Vault"]), 1)
    }

    func testDoubleFaced() {
        let card = ScryCard(id: "x", name: "Delver of Secrets // Insectile Aberration", set: "isd", collectorNumber: "51",
                            cardFaces: [CardFace(name: "Delver of Secrets"), CardFace(name: "Insectile Aberration")])
        let names = cardNames(card)
        XCTAssertEqual(titleSimilarity("Insectile Aberration", names), 1)
        XCTAssertEqual(titleSimilarity("Delver of Secrets", names), 1)
    }

    func testUsable() {
        XCTAssertTrue(titleUsable("Llanowar Elves", confidence: 88))
        XCTAssertFalse(titleUsable("Llanowar Elves", confidence: 30))
        XCTAssertFalse(titleUsable("Ox", confidence: 90))
    }
}
