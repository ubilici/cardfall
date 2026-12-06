import Foundation

// Price sounds (spec §3): the number is used as-is in its own currency, no conversion.
//   TCGplayer USD (foil price for foils) → else Cardmarket EUR → else Card Kingdom USD → else neutral blip,
//   using only the stores enabled in Settings → Price sources.
//   < 1 → coin clink · 1–10 → cash register · > 10 → jackpot
// All sounds are synthesised (no audio files): this renders them to PCM samples, the app plays them.
// Port of src/sound.ts (Web Audio graph → sample-level synthesis).

public enum PriceTier: String, Sendable { case none, coin, cash, jackpot }

/// Price that drives the sound, with its currency. `ck` is the Card Kingdom price from the daily extract, when known.
public func soundPrice(_ card: ScryCard, _ finish: Finish, sites: [Site] = Site.allCases, ck: Double? = nil) -> (value: Double, currency: Currency)? {
    let p = card.prices.forFinish(finish)
    if sites.contains(.tcgplayer), let usd = p.usd, !usd.isEmpty, let v = Double(usd) { return (v, .USD) }
    if sites.contains(.cardmarket), let eur = p.eur, !eur.isEmpty, let v = Double(eur) { return (v, .EUR) }
    if sites.contains(.cardkingdom), let ck { return (ck, .USD) }
    return nil
}

public func priceTier(_ value: Double?) -> PriceTier {
    guard let value, value.isFinite else { return .none }
    if value < 1 { return .coin }
    if value <= 10 { return .cash }
    return .jackpot
}

public enum SoundEffect: String, CaseIterable, Sendable { case shutter, fail, blip, coin, cash, jackpot }

public extension PriceTier {
    var effect: SoundEffect {
        switch self {
        case .none: return .blip
        case .coin: return .coin
        case .cash: return .cash
        case .jackpot: return .jackpot
        }
    }
}

/// Renders the effects as mono Float samples.
public struct SoundSynth {
    public let sampleRate: Double
    private var buf: [Float] = []
    private var rng: UInt64

    public init(sampleRate: Double = 44_100, seed: UInt64 = 0x5EED) {
        self.sampleRate = sampleRate
        rng = seed
    }

    private mutating func random() -> Double {
        rng = rng &* 6364136223846793005 &+ 1442695040888963407
        return Double(rng >> 11) / Double(1 << 53)
    }

    private mutating func ensure(_ seconds: Double) {
        let n = Int(seconds * sampleRate) + 1
        if buf.count < n { buf += [Float](repeating: 0, count: n - buf.count) }
    }

    public enum Wave { case sine, triangle, square }

    /// Oscillator with a linear attack and an exponential decay to silence at `at + dur` (Web Audio's ramps).
    mutating func tone(_ at: Double, _ freq: Double, _ dur: Double, _ gain: Double, _ wave: Wave = .sine, attack: Double = 0.003) {
        ensure(at + dur + 0.05)
        let start = Int(at * sampleRate), end = Int((at + dur) * sampleRate)
        let floorG = 0.0001
        for i in start..<end {
            let t = Double(i) / sampleRate - at
            let env: Double
            if t < attack {
                env = gain * t / attack
            } else {
                env = gain * pow(floorG / gain, (t - attack) / max(1e-6, dur - attack))
            }
            let ph = (freq * t).truncatingRemainder(dividingBy: 1)
            let s: Double
            switch wave {
            case .sine: s = sin(2 * .pi * ph)
            case .triangle: s = 4 * abs(ph - 0.5) - 1
            case .square: s = ph < 0.5 ? 1 : -1
            }
            buf[i] += Float(s * env)
        }
    }

    public enum Filter { case bandpass, highpass }

    /// Filtered noise burst (RBJ biquad), exponential decay.
    mutating func noise(_ at: Double, _ dur: Double, _ gain: Double, _ filter: Filter, _ freq: Double, q: Double = 1) {
        ensure(at + dur + 0.02)
        let w0 = 2 * .pi * freq / sampleRate
        let alpha = sin(w0) / (2 * q)
        let cw = cos(w0)
        var b0, b1, b2: Double
        switch filter {
        case .bandpass: (b0, b1, b2) = (alpha, 0, -alpha)
        case .highpass: (b0, b1, b2) = ((1 + cw) / 2, -(1 + cw), (1 + cw) / 2)
        }
        let a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha
        b0 /= a0; b1 /= a0; b2 /= a0
        let na1 = a1 / a0, na2 = a2 / a0
        var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
        let start = Int(at * sampleRate), end = Int((at + dur) * sampleRate)
        for i in start..<end {
            let t = Double(i) / sampleRate - at
            let x = random() * 2 - 1
            let y = b0 * x + b1 * x1 + b2 * x2 - na1 * y1 - na2 * y2
            (x2, x1, y2, y1) = (x1, x, y1, y)
            buf[i] += Float(y * gain * pow(0.0001 / gain, t / dur))
        }
    }

    /// Metallic strike: inharmonic partials with fast decay (a coin / small bell).
    mutating func clink(_ at: Double, _ base: Double, _ gain: Double, _ dur: Double = 0.35) {
        for (i, r) in [1, 2.76, 5.4, 8.93].enumerated() {
            tone(at, base * r, dur / (1 + Double(i) * 0.6), gain / (1 + Double(i) * 1.2), .sine, attack: 0.001)
        }
        noise(at, 0.02, gain * 0.5, .highpass, 6000)
    }

    /// Renders one effect, soft-limited so stacked layers never clip.
    public mutating func render(_ e: SoundEffect) -> [Float] {
        buf = []
        let t = 0.01
        switch e {
        case .shutter:
            noise(t, 0.035, 0.5, .bandpass, 2500, q: 0.8)
            tone(t, 180, 0.04, 0.25, .square)
            noise(t + 0.07, 0.03, 0.35, .bandpass, 3500, q: 0.8)
        case .fail:
            tone(t, 392, 0.18, 0.22, .triangle)
            tone(t + 0.12, 294, 0.28, 0.22, .triangle)
        case .blip:
            tone(t, 660, 0.12, 0.25, .sine, attack: 0.005)
            tone(t + 0.06, 520, 0.14, 0.18, .sine, attack: 0.005)
        case .coin:
            // A coin dropped on a table: strike + two smaller bounces.
            clink(t, 2093, 0.35, 0.4)
            clink(t + 0.11, 2120, 0.18, 0.25)
            clink(t + 0.18, 2150, 0.09, 0.18)
        case .cash:
            // "Ka-" (drawer mechanism) …
            noise(t, 0.06, 0.6, .bandpass, 1200, q: 1.5)
            tone(t, 90, 0.08, 0.3, .triangle)
            noise(t + 0.07, 0.05, 0.4, .bandpass, 1800, q: 2)
            // … "-ching" (register bell).
            let b = t + 0.13
            for (i, f) in [1568.0, 2093, 2637].enumerated() { tone(b, f, 0.9 - Double(i) * 0.2, 0.22 / Double(i + 1), .sine, attack: 0.002) }
            clink(b, 3136, 0.12, 0.5)
        case .jackpot:
            // Rising arpeggio …
            let notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093]
            for (i, f) in notes.enumerated() {
                tone(t + Double(i) * 0.06, f, 0.25, 0.2, .triangle)
                tone(t + Double(i) * 0.06, f * 2, 0.15, 0.05, .sine)
            }
            // … a bright major chord …
            let chord = t + Double(notes.count) * 0.06
            for f in [1046.5, 1318.5, 1568, 2093] { tone(chord, f, 1.2, 0.12, .triangle, attack: 0.01) }
            // … and a shower of coins.
            for _ in 0..<18 { clink(chord + 0.05 + random() * 1.1, 1800 + random() * 1400, 0.06 + random() * 0.08, 0.3) }
        }
        // Gentle limiter (like the web app's compressor).
        return buf.map { Float(tanh(Double($0) * 1.2) / 1.2) }
    }
}
