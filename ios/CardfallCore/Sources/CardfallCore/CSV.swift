import Foundation

// CSV exports for collection managers + a for-sale list, and CSV import parsing.
// Column names follow each site's own format so their importers recognise them. Port of src/csv.ts and
// the pure part of src/importer.ts.

public enum CsvFormat: String, CaseIterable, Sendable {
    case moxfield, archidekt, manabox

    public var name: String {
        switch self {
        case .moxfield: return "Moxfield"
        case .archidekt: return "Archidekt"
        case .manabox: return "ManaBox"
        }
    }
}

private let NEEDS_QUOTES = Rx("[\",\\n\\r]")

func csvCell(_ v: String) -> String {
    NEEDS_QUOTES.test(v) ? "\"" + v.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : v
}

public func toCsv(_ header: [String], _ rows: [[String]]) -> String {
    ([header] + rows).map { $0.map(csvCell).joined(separator: ",") }.joined(separator: "\r\n") + "\r\n"
}

private let MOXFIELD_CONDITION: [Condition: String] = [.NM: "Near Mint", .LP: "Lightly Played", .MP: "Moderately Played", .HP: "Heavily Played", .DMG: "Damaged"]
private let MANABOX_CONDITION: [Condition: String] = [.NM: "near_mint", .LP: "lightly_played", .MP: "moderately_played", .HP: "heavily_played", .DMG: "damaged"]
private let ARCHIDEKT_CONDITION: [Condition: String] = [.NM: "NM", .LP: "LP", .MP: "MP", .HP: "HP", .DMG: "D"]

private func capital(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
private func money(_ v: Double?) -> String { v.map { String(format: "%.2f", $0) } ?? "" }

/// Collection export. `filter` restricts to copies with a status (e.g. for-sale only).
public func collectionCsv(_ items: [InventoryItem], _ format: CsvFormat, filter: (CopyStatus) -> Bool = { _ in true }) -> String {
    let rows = items
        .map { i in (i: i, qty: i.copies.filter { filter($0.status) }.count, trade: i.statusCount(.sale)) }
        .filter { $0.qty > 0 }
    switch format {
    case .moxfield:
        return toCsv(
            ["Count", "Tradelist Count", "Name", "Edition", "Condition", "Language", "Foil", "Collector Number"],
            rows.map { r in
                [String(r.qty), String(min(r.trade, r.qty)), r.i.name, r.i.set, MOXFIELD_CONDITION[r.i.condition]!, "English",
                 r.i.finish == .nonfoil ? "" : r.i.finish.rawValue, r.i.number]
            }
        )
    case .archidekt:
        return toCsv(
            ["Quantity", "Name", "Finish", "Condition", "Date Added", "Language", "Edition Code", "Collector Number", "Scryfall ID"],
            rows.map { r in
                [String(r.qty), r.i.name, r.i.finish == .nonfoil ? "Normal" : capital(r.i.finish.rawValue), ARCHIDEKT_CONDITION[r.i.condition]!,
                 String(r.i.addedAt.prefix(10)), "EN", r.i.set, r.i.number, r.i.scryfallId]
            }
        )
    case .manabox:
        return toCsv(
            ["Name", "Set code", "Set name", "Collector number", "Foil", "Rarity", "Quantity", "Scryfall ID", "Condition", "Language"],
            rows.map { r in
                [r.i.name, r.i.set.uppercased(), r.i.setName, r.i.number, r.i.finish == .nonfoil ? "normal" : r.i.finish.rawValue, r.i.rarity,
                 String(r.qty), r.i.scryfallId, MANABOX_CONDITION[r.i.condition]!, "en"]
            }
        )
    }
}

/// For-sale list: one row per asking price, with each enabled market's NM price for reference.
public func forSaleCsv(_ items: [InventoryItem], sites: [Site] = Site.allCases) -> String {
    let markets = Site.allCases.filter { sites.contains($0) }
    let ck = sites.contains(.cardkingdom)
    var rows: [[String]] = []
    for i in items {
        var order: [String] = []
        var groups: [String: (qty: Int, price: Double?, currency: Currency?)] = [:]
        for c in i.copies where c.status == .sale {
            let k = "\(c.askPrice.map { String($0) } ?? "")|\(c.askCurrency?.rawValue ?? "")"
            if groups[k] == nil {
                order.append(k)
                groups[k] = (0, c.askPrice, c.askCurrency)
            }
            groups[k]!.qty += 1
        }
        for k in order {
            let g = groups[k]!
            var row: [String] = [String(g.qty), i.name, i.set.uppercased(), i.setName, i.number, i.finish.rawValue, i.condition.rawValue,
                                 money(g.price), g.price != nil ? (g.currency ?? .EUR).rawValue : ""]
            row += markets.map { money(i.prices[$0]) }
            if ck { row.append(money(i.ckBuylist)) }
            row.append(i.scryfallId)
            rows.append(row)
        }
    }
    var header: [String] = ["Quantity", "Name", "Set", "Set Name", "Collector Number", "Finish", "Condition", "Asking Price", "Asking Currency"]
    header += markets.map { "\($0.name) \($0.currency.rawValue)" }
    if ck { header.append("Card Kingdom Buylist USD") }
    header.append("Scryfall ID")
    return toCsv(header, rows)
}

// MARK: - Import

/// RFC 4180-ish CSV parser: quoted fields, doubled quotes, newlines inside quotes, CRLF, BOM.
public func parseCsv(_ text: String) -> [[String]] {
    var rows: [[String]] = []
    var row: [String] = []
    var cur = ""
    var q = false
    var src = Array(text.unicodeScalars)
    if src.first == "\u{FEFF}" { src.removeFirst() }
    var i = 0
    while i < src.count {
        let ch = src[i]
        if q {
            if ch == "\"" && i + 1 < src.count && src[i + 1] == "\"" {
                cur.unicodeScalars.append("\"")
                i += 1
            } else if ch == "\"" {
                q = false
            } else {
                cur.unicodeScalars.append(ch)
            }
        } else if ch == "\"" {
            q = true
        } else if ch == "," {
            row.append(cur)
            cur = ""
        } else if ch == "\n" || ch == "\r" {
            if ch == "\r" && i + 1 < src.count && src[i + 1] == "\n" { i += 1 }
            row.append(cur)
            rows.append(row)
            row = []
            cur = ""
        } else {
            cur.unicodeScalars.append(ch)
        }
        i += 1
    }
    if !cur.isEmpty || !row.isEmpty {
        row.append(cur)
        rows.append(row)
    }
    return rows.filter { $0.contains { !$0.trimmed.isEmpty } }
}

public struct ImportRow: Equatable, Sendable {
    public var line: Int
    public var qty: Int
    /// Copies marked for trade/sale (Moxfield "Tradelist Count").
    public var forSale: Int
    public var name: String?
    public var set: String?
    public var number: String?
    public var scryfallId: String?
    public var finish: Finish
    public var condition: Condition
}

private func normHeader(_ h: String) -> String { String(h.lowercased().filter { $0 >= "a" && $0 <= "z" }) }

private let COLS: [(String, [String])] = [
    ("qty", ["count", "quantity", "qty", "amount"]),
    ("forSale", ["tradelistcount"]),
    ("name", ["name", "cardname"]),
    ("set", ["edition", "setcode", "editioncode", "set"]),
    ("number", ["collectornumber", "cardnumber", "number", "collectorsnumber"]),
    ("scryfallId", ["scryfallid"]),
    ("finish", ["foil", "finish", "printing"]),
    ("condition", ["condition"]),
]

private let NONFOIL_WORDS = Rx("^(no|false|0|normal|nonfoil|non-foil|non foil|regular)$")
private let FOIL_WORDS = Rx("foil|^(yes|true|1)$")

public func parseFinish(_ v: String?) -> Finish {
    let s = (v ?? "").trimmed.lowercased()
    if s.contains("etched") { return .etched }
    if s.isEmpty || NONFOIL_WORDS.test(s) { return .nonfoil }
    if FOIL_WORDS.test(s) { return .foil }
    return .nonfoil
}

private let COND_NM = Rx("^(m|mint|nm|near mint|nearmint)$")
private let COND_LP = Rx("^(lp|lightly played|light played|ex|excellent|sp|slightly played)$")
private let COND_MP = Rx("^(mp|moderately played|gd|good)$")
private let COND_HP = Rx("^(hp|heavily played|heavy played|played|pl)$")
private let COND_DMG = Rx("^(d|dmg|damaged|poor|po)$")

public func parseCondition(_ v: String?) -> Condition {
    let s = (v ?? "").trimmed.lowercased().replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ")
    if s.isEmpty || COND_NM.test(s) { return .NM }
    if COND_LP.test(s) { return .LP }
    if COND_MP.test(s) { return .MP }
    if COND_HP.test(s) { return .HP }
    if COND_DMG.test(s) { return .DMG }
    return .NM
}

private let UUID_RX = Rx("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", caseInsensitive: true)

public struct CsvImportError: Error, LocalizedError {
    public let message: String
    public init(message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// Turns CSV text into import rows. Throws if no usable columns are found.
public func rowsFromCsv(_ text: String) throws -> (rows: [ImportRow], skipped: Int) {
    var table = parseCsv(text)
    if table.first?.first?.lowercased().hasPrefix("sep=") == true { table.removeFirst() }
    if table.count < 2 { throw CsvImportError(message: "The file has no rows.") }
    let header = table[0].map(normHeader)
    var idx: [String: Int] = [:]
    for (k, names) in COLS { idx[k] = header.firstIndex(where: { names.contains($0) }) ?? -1 }
    if idx["name"]! < 0 && idx["scryfallId"]! < 0 { throw CsvImportError(message: "No \"Name\" or \"Scryfall ID\" column found.") }
    var rows: [ImportRow] = []
    var skipped = 0
    for (n, r) in table.dropFirst().enumerated() {
        let get = { (k: String) -> String? in
            let i = idx[k]!
            guard i >= 0, i < r.count else { return nil }
            let v = r[i].trimmed
            return v.isEmpty ? nil : v
        }
        let qty = idx["qty"]! >= 0 ? (Int(get("qty") ?? "0") ?? 0) : 1
        let id = get("scryfallId")
        let name = get("name")
        let validId = id.map { UUID_RX.test($0) } ?? false
        if !(qty > 0) || (name == nil && !validId) {
            skipped += 1
            continue
        }
        rows.append(ImportRow(
            line: n + 2, qty: qty, forSale: min(qty, max(0, Int(get("forSale") ?? "0") ?? 0)), name: name, set: get("set")?.lowercased(),
            number: get("number"), scryfallId: validId ? id!.lowercased() : nil, finish: parseFinish(get("finish")),
            condition: parseCondition(get("condition"))
        ))
    }
    return (rows, skipped)
}

/// Best Scryfall identifier for a row: id, then set + number, then name (+ set).
public func identifierFor(_ r: ImportRow) -> [String: String] {
    if let id = r.scryfallId { return ["id": id] }
    if let set = r.set, let number = r.number { return ["set": set, "collector_number": stripZeros(number)] }
    if let set = r.set { return ["name": r.name ?? "", "set": set] }
    return ["name": r.name ?? ""]
}

/// Finds the card Scryfall returned for an identifier.
public func matchCard(_ ident: [String: String], _ cards: [ScryCard]) -> ScryCard? {
    if let id = ident["id"] { return cards.first { $0.id == id } }
    if let num = ident["collector_number"], let set = ident["set"] {
        return cards.first { $0.set == set.lowercased() && $0.collectorNumber == num }
    }
    let n = (ident["name"] ?? "").lowercased()
    let set = ident["set"]?.lowercased()
    return cards.first { c in
        (c.name.lowercased() == n || c.name.lowercased().components(separatedBy: " // ")[0] == n) && (set == nil || c.set == set)
    }
}

/// The finish an imported row gets on this printing.
public func importFinish(_ wanted: Finish, _ card: ScryCard) -> Finish {
    let f = card.finishList
    if f.contains(wanted) { return wanted }
    if wanted == .nonfoil { return f.first ?? .nonfoil }
    return f.contains(.foil) ? .foil : wanted
}
