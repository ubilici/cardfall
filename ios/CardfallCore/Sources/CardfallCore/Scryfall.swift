import Foundation

// Scryfall card model (the fields Cardfall uses) and helpers. Port of src/scryfall.ts.

public enum Finish: String, Codable, CaseIterable, Sendable {
    case nonfoil, foil, etched

    public var label: String {
        switch self {
        case .nonfoil: return "Non-foil"
        case .foil: return "Foil"
        case .etched: return "Etched"
        }
    }
}

public struct ImageUris: Codable, Equatable, Sendable {
    public var small: String?
    public var normal: String?
    public var large: String?
    public var png: String?
    public var artCrop: String?
    public var borderCrop: String?

    enum CodingKeys: String, CodingKey {
        case small, normal, large, png
        case artCrop = "art_crop"
        case borderCrop = "border_crop"
    }

    public init(small: String? = nil, normal: String? = nil) {
        self.small = small
        self.normal = normal
    }

    public func url(_ size: ImageSize) -> String? {
        switch size {
        case .small: return small
        case .normal: return normal
        case .large: return large
        }
    }
}

public enum ImageSize: Sendable { case small, normal, large }

public struct ScryPrices: Codable, Equatable, Sendable {
    public var usd: String?
    public var usdFoil: String?
    public var usdEtched: String?
    public var eur: String?
    public var eurFoil: String?
    public var eurEtched: String?

    enum CodingKeys: String, CodingKey {
        case usd, eur
        case usdFoil = "usd_foil"
        case usdEtched = "usd_etched"
        case eurFoil = "eur_foil"
        case eurEtched = "eur_etched"
    }

    public init(usd: String? = nil, usdFoil: String? = nil, usdEtched: String? = nil, eur: String? = nil, eurFoil: String? = nil, eurEtched: String? = nil) {
        self.usd = usd
        self.usdFoil = usdFoil
        self.usdEtched = usdEtched
        self.eur = eur
        self.eurFoil = eurFoil
        self.eurEtched = eurEtched
    }

    /// (EUR, USD) for a finish, as Scryfall's strings.
    public func forFinish(_ f: Finish) -> (eur: String?, usd: String?) {
        switch f {
        case .foil: return (eurFoil, usdFoil)
        case .etched: return (eurEtched, usdEtched)
        case .nonfoil: return (eur, usd)
        }
    }
}

public struct PurchaseUris: Codable, Equatable, Sendable {
    public var tcgplayer: String?
    public var cardmarket: String?

    public init(tcgplayer: String? = nil, cardmarket: String? = nil) {
        self.tcgplayer = tcgplayer
        self.cardmarket = cardmarket
    }
}

public struct CardFace: Codable, Equatable, Sendable {
    public var name: String
    public var imageUris: ImageUris?
    public var colors: [String]?

    enum CodingKeys: String, CodingKey {
        case name, colors
        case imageUris = "image_uris"
    }

    public init(name: String, imageUris: ImageUris? = nil, colors: [String]? = nil) {
        self.name = name
        self.imageUris = imageUris
        self.colors = colors
    }
}

public struct ScryCard: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var name: String
    public var lang: String
    public var set: String
    public var setName: String
    public var collectorNumber: String
    public var rarity: String
    public var finishes: [String]
    public var prices: ScryPrices
    public var colors: [String]?
    public var typeLine: String?
    public var imageUris: ImageUris?
    public var cardFaces: [CardFace]?
    public var releasedAt: String?
    public var scryfallUri: String?
    public var printedName: String?
    public var flavorName: String?
    /// Store pages of this printing (TCGplayer, Cardmarket, …).
    public var purchaseUris: PurchaseUris?

    enum CodingKeys: String, CodingKey {
        case id, name, lang, set, rarity, finishes, prices, colors
        case setName = "set_name"
        case collectorNumber = "collector_number"
        case typeLine = "type_line"
        case imageUris = "image_uris"
        case cardFaces = "card_faces"
        case releasedAt = "released_at"
        case scryfallUri = "scryfall_uri"
        case printedName = "printed_name"
        case flavorName = "flavor_name"
        case purchaseUris = "purchase_uris"
    }

    public init(
        id: String, name: String, set: String, collectorNumber: String, lang: String = "en", setName: String = "", rarity: String = "common",
        finishes: [String] = ["nonfoil", "foil"], prices: ScryPrices = ScryPrices(), colors: [String]? = nil, typeLine: String? = nil,
        imageUris: ImageUris? = nil, cardFaces: [CardFace]? = nil, releasedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.lang = lang
        self.set = set
        self.setName = setName
        self.collectorNumber = collectorNumber
        self.rarity = rarity
        self.finishes = finishes
        self.prices = prices
        self.colors = colors
        self.typeLine = typeLine
        self.imageUris = imageUris
        self.cardFaces = cardFaces
        self.releasedAt = releasedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        lang = try c.decodeIfPresent(String.self, forKey: .lang) ?? "en"
        set = try c.decode(String.self, forKey: .set)
        setName = try c.decodeIfPresent(String.self, forKey: .setName) ?? ""
        collectorNumber = try c.decode(String.self, forKey: .collectorNumber)
        rarity = try c.decodeIfPresent(String.self, forKey: .rarity) ?? ""
        finishes = try c.decodeIfPresent([String].self, forKey: .finishes) ?? ["nonfoil"]
        prices = try c.decodeIfPresent(ScryPrices.self, forKey: .prices) ?? ScryPrices()
        colors = try c.decodeIfPresent([String].self, forKey: .colors)
        typeLine = try c.decodeIfPresent(String.self, forKey: .typeLine)
        imageUris = try c.decodeIfPresent(ImageUris.self, forKey: .imageUris)
        cardFaces = try c.decodeIfPresent([CardFace].self, forKey: .cardFaces)
        releasedAt = try c.decodeIfPresent(String.self, forKey: .releasedAt)
        scryfallUri = try c.decodeIfPresent(String.self, forKey: .scryfallUri)
        printedName = try c.decodeIfPresent(String.self, forKey: .printedName)
        flavorName = try c.decodeIfPresent(String.self, forKey: .flavorName)
        purchaseUris = try c.decodeIfPresent(PurchaseUris.self, forKey: .purchaseUris)
    }

    public var finishList: [Finish] { finishes.compactMap(Finish.init(rawValue:)) }

    /// Image URL, falling back to the first face of double-faced cards.
    public func image(_ size: ImageSize = .normal) -> String? {
        imageUris?.url(size) ?? cardFaces?.first?.imageUris?.url(size)
    }

    /// Colours, falling back to the faces of double-faced cards.
    public var allColors: [String] {
        if let colors { return colors }
        return unique((cardFaces ?? []).flatMap { $0.colors ?? [] })
    }
}

/// Picks the finish: the read foil flag where the printing allows it.
public func finishFor(_ card: ScryCard, foil: Bool?) -> Finish {
    let f = card.finishList.isEmpty ? [Finish.nonfoil] : card.finishList
    if foil == true { return f.contains(.foil) ? .foil : f.contains(.etched) ? .etched : f[0] }
    return f.contains(.nonfoil) ? .nonfoil : f[0]
}

/// Does this printing exist both as non-foil and as foil/etched?
public func hasBothFinishes(_ card: ScryCard) -> Bool {
    card.finishes.contains("nonfoil") && card.finishes.contains { $0 != "nonfoil" }
}
