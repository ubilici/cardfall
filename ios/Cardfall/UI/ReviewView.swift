import CardfallCore
import SwiftUI

/// The review window over the camera picture (port of the web app's review panel).
struct ReviewView: View {
    @EnvironmentObject var app: AppModel
    @ObservedObject var review: ReviewModel
    @FocusState private var focus: Field?
    @State private var popScale: CGFloat = 1

    enum Field { case set, number }

    var body: some View {
        VStack {
            Spacer()
            VStack(spacing: 0) {
                if review.picking { picker } else { cardPanel }
                progressBar
            }
            .background(Theme.panel.opacity(0.97), in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(Theme.line))
            .padding(.horizontal, 8)
            .padding(.bottom, 8)
        }
        .onChange(of: review.popCount) {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            popScale = 0.86
            withAnimation(.spring(response: 0.28, dampingFraction: 0.55)) { popScale = 1 }
        }
    }

    // MARK: Card

    private var cardPanel: some View {
        let c = review.card
        return ScrollView {
            HStack(alignment: .top, spacing: 12) {
                cardImage(c)
                    .frame(width: 140)
                    .scaleEffect(popScale)
                    .overlay(Sparkles(trigger: review.sparkleCount))
                    .background(GeometryReader { g in
                        Color.clear
                            .onAppear { app.reviewCardFrame = g.frame(in: .named("root")) }
                            .onChange(of: g.frame(in: .named("root"))) { _, f in app.reviewCardFrame = f }
                    })
                VStack(alignment: .leading, spacing: 6) {
                    Text(c?.name ?? "Unknown card").font(.headline).lineLimit(2)
                    if let c {
                        // Set, number and rarity on one line; the badges move below when they don't fit beside it.
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 6) {
                                meta(c)
                                badges
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                meta(c)
                                HStack(spacing: 6) { badges }
                            }
                        }
                        prices(c)
                    } else {
                        Text(review.rec.error ?? "Tap to enter set code and number").font(.caption).foregroundStyle(Theme.muted)
                    }
                    if !review.editing {
                        if review.asking == .name { nameQuestion }
                        if review.asking == .foil { foilQuestion }
                    }
                    if review.editing {
                        editor
                    } else if review.asking == nil {
                        Text("Tap to edit").font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(14)
            if app.settings.advanced && app.settings.showDebug { DebugInfo(entry: review.entry, rec: review.rec).padding(.horizontal, 14).padding(.bottom, 10) }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: review.editing || (app.settings.advanced && app.settings.showDebug) ? 480 : 300)
        .contentShape(Rectangle())
        .onTapGesture { if !review.editing && review.asking == nil { review.openEditor() } }
    }

    @ViewBuilder
    private func cardImage(_ c: ScryCard?) -> some View {
        if let url = c?.image(.normal).flatMap(URL.init(string:)) {
            CardImage(url: url, foil: review.finish != .nonfoil, corner: 8)
        } else {
            ZStack(alignment: .bottom) {
                if let img = UIImage(data: review.thumb) {
                    Image(uiImage: img).resizable().aspectRatio(contentMode: .fit)
                } else {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.panel2).aspectRatio(63.0 / 88.0, contentMode: .fit)
                }
                Text("Not recognised").font(.caption.bold()).padding(4).frame(maxWidth: .infinity).background(Theme.bad.opacity(0.85))
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    private func meta(_ c: ScryCard) -> some View {
        Text("\(c.set.uppercased()) #\(c.collectorNumber) · \(c.rarity)")
            .font(.caption).foregroundStyle(Theme.muted)
            .lineLimit(1).fixedSize()
    }

    @ViewBuilder
    private var badges: some View {
        if review.finish != .nonfoil {
            Text(review.finish == .etched ? "ETCHED" : "FOIL").font(.caption2.bold())
                .padding(.horizontal, 5).padding(.vertical, 2)
                .foregroundStyle(.black).background(Theme.foil, in: Capsule())
                .fixedSize()
        }
        if let m = review.entry.method {
            Text(m.rawValue).font(.caption2).padding(.horizontal, 5).padding(.vertical, 2)
                .background(Theme.panel2, in: Capsule())
                .fixedSize()
        }
    }

    /// Store rows with Go links (Cardmarket / TCGplayer pages from Scryfall, Card Kingdom from the daily extract).
    /// Prices come from the daily extract (same source as the inventory and the history), Scryfall until it loads.
    /// The Card Kingdom buylist shows in the inventory. Only the stores enabled in Settings → Price sources.
    private func prices(_ c: ScryCard) -> some View {
        let p = c.prices.forFinish(review.finish)
        let d = review.daily
        let url = { (s: String?) in s.flatMap(URL.init(string:)) }
        let sites = review.sites
        return VStack(alignment: .leading, spacing: 4) {
            if sites.contains(.cardmarket) {
                PriceLine(site: .cardmarket, value: d?.cardmarket ?? p.eur.flatMap(Double.init),
                          url: url(c.purchaseUris?.cardmarket ?? storeSearchLink(.cardmarket, c.name)))
            }
            if sites.contains(.tcgplayer) {
                PriceLine(site: .tcgplayer, value: d?.tcgplayer ?? p.usd.flatMap(Double.init),
                          url: url(c.purchaseUris?.tcgplayer ?? storeSearchLink(.tcgplayer, c.name)))
            }
            if sites.contains(.cardkingdom) {
                PriceLine(site: .cardkingdom, value: d?.cardkingdom, loading: d == nil,
                          url: d.flatMap { url($0.ckLink ?? storeSearchLink(.cardkingdom, c.name)) })
            }
        }
        .padding(.top, 2)
    }

    // MARK: Questions

    private var nameQuestion: some View {
        let nc = review.rec.nameCheck
        return VStack(alignment: .leading, spacing: 6) {
            (Text("Is this ") + Text(review.card?.name ?? "").bold() + Text("?")).font(.subheadline)
            if let nc { Text("The title reads “\(nc.read)”.").font(.caption).foregroundStyle(Theme.muted) }
            HStack(spacing: 6) {
                Button("Yes") { if let c = review.card { review.answerName(c) } }.buttonStyle(PillButtonStyle(primary: true))
                if let alt = nc?.alt {
                    Button("\(alt.name) #\(alt.collectorNumber)") { review.answerName(alt) }.buttonStyle(PillButtonStyle()).lineLimit(1)
                }
                Button("Edit") { review.openEditor() }.buttonStyle(PillButtonStyle())
            }
        }
        .padding(10)
        .background(Theme.ok.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
    }

    private var foilQuestion: some View {
        HStack(spacing: 8) {
            Text("Foil?").font(.subheadline.bold())
            Button("Yes") { review.answerFoil(true) }.buttonStyle(PillButtonStyle(primary: true))
            Button("No") { review.answerFoil(false) }.buttonStyle(PillButtonStyle())
        }
        .padding(10)
        .background(Theme.ok.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
    }

    // MARK: Editor

    private var editor: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                field("Set", $review.setText, .set)
                    .textInputAutocapitalization(.characters)
                field("Number", $review.numText, .number)
                    .keyboardType(.numbersAndPunctuation)
            }
            let finishes = review.card?.finishList ?? [.nonfoil, .foil]
            Picker("Finish", selection: Binding(get: { review.finish }, set: { review.setFinish($0) })) {
                ForEach([Finish.nonfoil, .foil, .etched].filter(finishes.contains), id: \.self) { f in
                    Text(f.label).tag(f)
                }
            }
            .pickerStyle(.segmented)
            if review.card != nil {
                Button(review.onTheList ? "✓ The List (tap for original)" : "From The List?") { review.toggleTheList() }
                    .font(.caption)
            }
            if !review.editStatus.isEmpty { Text(review.editStatus).font(.caption).foregroundStyle(Theme.muted) }
            HStack {
                Button("Discard", role: .destructive) { review.finishReview(removed: true) }.buttonStyle(PillButtonStyle())
                Spacer()
                Button("Done") { review.finishReview(removed: false) }.buttonStyle(PillButtonStyle(primary: true))
            }
        }
    }

    private func field(_ label: String, _ text: Binding<String>, _ f: Field) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption2).foregroundStyle(Theme.muted)
            TextField(label, text: text)
                .autocorrectionDisabled()
                .font(.body.monospaced())
                .padding(8)
                .background(Theme.panel2, in: RoundedRectangle(cornerRadius: 8))
                .focused($focus, equals: f)
                .submitLabel(.done)
                .onChange(of: text.wrappedValue) { review.fieldsChanged() }
        }
    }

    // MARK: Picker

    private var picker: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Which printing of \(review.rec.card?.name ?? "this card")?").font(.headline)
            Text("Set code could not be read. Tap the matching printing.").font(.caption).foregroundStyle(Theme.muted)
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 96), spacing: 8)], spacing: 8) {
                    ForEach(review.rec.candidates ?? [], id: \.id) { c in
                        Button { review.pick(c) } label: {
                            VStack(spacing: 3) {
                                CardImage(url: c.image(.small).flatMap(URL.init(string:)), corner: 6)
                                Text("\(c.set.uppercased()) #\(c.collectorNumber)").font(.caption2.monospaced()).lineLimit(1)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if app.settings.advanced && app.settings.showDebug { DebugInfo(entry: review.entry, rec: review.rec) }
            }
            .frame(maxHeight: 360)
            HStack {
                Button("Discard", role: .destructive) { review.finishReview(removed: true) }.buttonStyle(PillButtonStyle())
                Spacer()
                Button("Enter manually") { review.enterManually() }.buttonStyle(PillButtonStyle())
            }
        }
        .padding(14)
    }

    // MARK: Progress

    private var progressBar: some View {
        TimelineView(.animation(paused: !review.timerRunning)) { ctx in
            let elapsed = review.timerElapsed + (review.timerStart.map { ctx.date.timeIntervalSince($0) } ?? 0)
            let f = min(1, max(0, elapsed / max(0.01, review.timerDuration)))
            GeometryReader { g in
                Rectangle().fill(review.timerRunning ? Theme.accent : Theme.line).frame(width: g.size.width * (review.timerRunning ? f : 1))
            }
        }
        .frame(height: 3)
        .clipShape(Capsule())
        .padding(.horizontal, 14)
        .padding(.bottom, 8)
    }
}

/// OCR crops, raw text and the decision log (Advanced → debug info).
struct DebugInfo: View {
    let entry: ScanEntry
    let rec: Recognition

    var body: some View {
        let p = rec.parsed
        let foil = p.foil == nil ? "" : p.foil == true ? "★" : "•"
        DisclosureGroup("OCR · \(rec.ms) ms · read: \(p.setCode ?? "?") #\(p.collectorNumber ?? "?") \(p.lang ?? "") \(foil)") {
            VStack(alignment: .leading, spacing: 6) {
                DataImage(url: entry.crops.collectorOcr)
                ForEach(Array(entry.ocr.collector.enumerated()), id: \.offset) { item in
                    let o = item.element
                    Text("[\(o.pass)] \(o.text.isEmpty ? "∅" : o.text)").font(.caption2.monospaced())
                }
                DataImage(url: entry.crops.title)
                if let t = entry.ocr.title { Text("[title] \(t.isEmpty ? "∅" : t) → \(entry.ocr.titleQuery ?? "")").font(.caption2.monospaced()) }
                Text(entry.log.joined(separator: "\n")).font(.caption2.monospaced()).foregroundStyle(Theme.muted)
            }
            .textSelection(.enabled)
        }
        .font(.caption)
    }
}

/// An image from a data: URL (scan-log crops).
struct DataImage: View {
    let url: String?

    var body: some View {
        if let url, let comma = url.firstIndex(of: ","), let data = Data(base64Encoded: String(url[url.index(after: comma)...])),
           let img = UIImage(data: data) {
            Image(uiImage: img).resizable().aspectRatio(contentMode: .fit).frame(maxHeight: 60)
                .background(Color.white).clipShape(RoundedRectangle(cornerRadius: 4))
        }
    }
}
