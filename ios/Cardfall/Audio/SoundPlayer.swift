import AVFoundation
import CardfallCore
import UIKit

/// Plays the synthesised effects (rendered once by CardfallCore's SoundSynth) and haptics.
final class SoundPlayer: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private var players: [AVAudioPlayerNode] = []
    private var next = 0
    private let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!
    private var buffers: [SoundEffect: AVAudioPCMBuffer] = [:]
    private let queue = DispatchQueue(label: "cardfall.sound")
    private var started = false

    var enabled = true
    var volume: Float = 0.8 {
        didSet { engine.mainMixerNode.outputVolume = volume }
    }

    var haptics = true
    private let impact = UIImpactFeedbackGenerator(style: .rigid)
    private let notify = UINotificationFeedbackGenerator()

    init() {
        for _ in 0..<4 {
            let p = AVAudioPlayerNode()
            engine.attach(p)
            engine.connect(p, to: engine.mainMixerNode, format: format)
            players.append(p)
        }
        // Render every effect up front, off the main thread.
        queue.async {
            var synth = SoundSynth(sampleRate: 44_100)
            for e in SoundEffect.allCases {
                let pcm = synth.render(e)
                guard let buf = AVAudioPCMBuffer(pcmFormat: self.format, frameCapacity: AVAudioFrameCount(pcm.count)) else { continue }
                buf.frameLength = AVAudioFrameCount(pcm.count)
                pcm.withUnsafeBufferPointer { src in buf.floatChannelData![0].update(from: src.baseAddress!, count: pcm.count) }
                self.buffers[e] = buf
            }
        }
    }

    private func ensureStarted() -> Bool {
        if started && engine.isRunning { return true }
        do {
            // Plays with the ringer switch on silent too (the scanning feedback is the point) and mixes with music.
            try AVAudioSession.sharedInstance().setCategory(.playback, options: [.mixWithOthers])
            try AVAudioSession.sharedInstance().setActive(true)
            engine.mainMixerNode.outputVolume = volume
            try engine.start()
            for p in players { p.play() }
            started = true
            return true
        } catch {
            return false
        }
    }

    func play(_ e: SoundEffect) {
        guard enabled else { return }
        queue.async {
            guard let buf = self.buffers[e], self.ensureStarted() else { return }
            let p = self.players[self.next % self.players.count]
            self.next += 1
            p.scheduleBuffer(buf, at: nil, options: .interrupts, completionHandler: nil)
            if !p.isPlaying { p.play() }
        }
    }

    /// Price sound for a card + finish from the enabled stores; returns the tier (jackpot gets sparkles in the UI).
    @discardableResult
    func playPrice(_ card: ScryCard, _ finish: Finish, sites: [Site] = Site.allCases, ck: Double? = nil) -> PriceTier {
        let tier = priceTier(soundPrice(card, finish, sites: sites, ck: ck)?.value)
        play(tier.effect)
        if haptics && tier == .jackpot { DispatchQueue.main.async { self.notify.notificationOccurred(.success) } }
        return tier
    }

    func shutter() {
        play(.shutter)
        if haptics { DispatchQueue.main.async { self.impact.impactOccurred() } }
    }

    func fail() {
        play(.fail)
        if haptics { DispatchQueue.main.async { self.notify.notificationOccurred(.warning) } }
    }
}
