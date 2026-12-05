import CardfallCore
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

extension GrayImage {
    /// 8-bit grayscale CGImage of the buffer.
    public var cgImage: CGImage? {
        guard w > 0, h > 0, let provider = CGDataProvider(data: Data(data) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: provider, decode: nil,
                       shouldInterpolate: false, intent: .defaultIntent)
    }

    /// Any CGImage drawn into 8-bit gray.
    public init?(cgImage cg: CGImage) {
        let w = cg.width, h = cg.height
        guard w > 0, h > 0 else { return nil }
        var data = [UInt8](repeating: 0, count: w * h)
        let ok = data.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard ok else { return nil }
        self.init(w: w, h: h, data: data)
    }

    /// Decodes PNG/JPEG bytes.
    public init?(imageData: Data) {
        guard let src = CGImageSourceCreateWithData(imageData as CFData, nil),
              let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
        self.init(cgImage: cg)
    }

    /// Decodes a `data:image/…;base64,…` URL (the crops of a debug export).
    public init?(dataURL: String) {
        guard let comma = dataURL.firstIndex(of: ","), let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else { return nil }
        self.init(imageData: data)
    }

    public var pngData: Data? {
        guard let cg = cgImage else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, nil)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }

    /// data:image/png;base64,… (as in the web app's debug export).
    public var pngDataURL: String? { pngData.map { "data:image/png;base64," + $0.base64EncodedString() } }
}

/// Apple Vision text recognition (the engine behind Live Text): runs on-device on the Neural Engine.
public enum VisionOCR {
    /// Recognises text in a dark-on-light crop. Word boxes come back in the image's pixels (top-left origin).
    public static func read(_ img: GrayImage, languageCorrection: Bool, customWords: [String] = []) throws -> OcrResult {
        guard let cg = img.cgImage else { return OcrResult(text: "", confidence: 0) }
        let t0 = Date()
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = languageCorrection
        req.recognitionLanguages = ["en-US"]
        if !customWords.isEmpty { req.customWords = customWords }
        try VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:]).perform([req])
        let W = Double(img.w), H = Double(img.h)
        func px(_ r: CGRect) -> OcrBox {
            OcrBox(x0: Double(r.minX) * W, y0: (1 - Double(r.maxY)) * H, x1: Double(r.maxX) * W, y1: (1 - Double(r.minY)) * H)
        }
        var frags: [OcrFragment] = []
        for obs in req.results ?? [] {
            guard let cand = obs.topCandidates(1).first else { continue }
            let s = cand.string
            var words: [(text: String, box: OcrBox)] = []
            for (w, range) in wordRanges(s) {
                if let r = try? cand.boundingBox(for: range) {
                    words.append((w, px(r.boundingBox)))
                }
            }
            frags.append(OcrFragment(text: s, box: px(obs.boundingBox), confidence: Double(cand.confidence), words: words))
        }
        return assembleOcr(frags, ms: Int(Date().timeIntervalSince(t0) * 1000))
    }
}

/// The collector-line OCR passes of the iOS app, shared with the replay tool so both read exactly alike.
public enum VisionCollector {
    /// Scale of the collector crop (~30 px cap height), as in the web app.
    public static let pxPerMm = 24.0
    public static let passNames = ["gray", "binary"]

    /// Normalised (dark on light) and padded: the gray pass input and the image the ★/• shape check uses.
    public static func grayInput(_ raw: GrayImage) -> GrayImage {
        pad(normalizeForOcr(raw).img, 16)
    }

    /// Adaptive-binarised and padded.
    public static func binaryInput(_ raw: GrayImage) -> GrayImage {
        pad(adaptiveBinarize(normalizeForOcr(raw).img, window: Int(3 * pxPerMm), t: 0.15), 16)
    }

    /// OCR of pass `i` on a raw collector crop, plus the image its word boxes refer to.
    public static func read(_ raw: GrayImage, pass i: Int) throws -> (OcrResult, GrayImage) {
        let gray = grayInput(raw)
        let input = i == 0 ? gray : binaryInput(raw)
        var r = try VisionOCR.read(input, languageCorrection: false)
        r.pass = passNames[i]
        return (r, gray)
    }
}
