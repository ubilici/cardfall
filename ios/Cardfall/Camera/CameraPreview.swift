import AVFoundation
import CardfallCore
import SwiftUI

/// UIView backed by the capture preview layer (aspect-fit, rotated upright for portrait).
final class PreviewUIView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    var onLayout: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        if let c = previewLayer.connection, c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
        onLayout?()
    }
}

/// Converts between normalised frame points (unrotated sensor space, what calibration stores) and view points.
@MainActor
final class PreviewBridge: ObservableObject {
    weak var view: PreviewUIView?
    /// Bumped when the preview's geometry changes, so overlays redraw.
    @Published var revision = 0

    /// Demo mode (no camera): a still portrait picture of this size, aspect-fit in a view of `demoView`.
    var demoPicture: CGSize?
    var demoView: CGSize = .zero {
        didSet { if demoView != oldValue { revision += 1 } }
    }

    /// The demo picture's rectangle in the view.
    private var demoRect: CGRect? {
        guard let pic = demoPicture, pic.width > 0, demoView.width > 0 else { return nil }
        let s = min(demoView.width / pic.width, demoView.height / pic.height)
        let w = pic.width * s, h = pic.height * s
        return CGRect(x: (demoView.width - w) / 2, y: (demoView.height - h) / 2, width: w, height: h)
    }

    func toView(_ p: Point) -> CGPoint {
        // The frame is landscape; the picture is shown rotated 90° clockwise: frame (x, y) → upright (1 − y, x).
        if let r = demoRect { return CGPoint(x: r.minX + (1 - p.y) * r.width, y: r.minY + p.x * r.height) }
        guard let l = view?.previewLayer else { return .zero }
        return l.layerPointConverted(fromCaptureDevicePoint: CGPoint(x: p.x, y: p.y))
    }

    func toFrame(_ p: CGPoint) -> Point {
        if let r = demoRect { return Point(x: (p.y - r.minY) / r.height, y: 1 - (p.x - r.minX) / r.width) }
        guard let l = view?.previewLayer else { return Point(x: 0, y: 0) }
        let d = l.captureDevicePointConverted(fromLayerPoint: p)
        return Point(x: Double(d.x), y: Double(d.y))
    }

    /// The picture's rectangle in the view (aspect fit).
    var pictureRect: CGRect {
        if let r = demoRect { return r }
        guard let l = view?.previewLayer else { return .zero }
        return l.layerRectConverted(fromMetadataOutputRect: CGRect(x: 0, y: 0, width: 1, height: 1))
    }
}

struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession
    let bridge: PreviewBridge

    func makeUIView(context: Context) -> PreviewUIView {
        let v = PreviewUIView()
        v.backgroundColor = .black
        v.previewLayer.session = session
        v.previewLayer.videoGravity = .resizeAspect
        bridge.view = v
        v.onLayout = { [weak bridge] in
            DispatchQueue.main.async { bridge?.revision += 1 }
        }
        return v
    }

    func updateUIView(_ uiView: PreviewUIView, context: Context) {
        bridge.view = uiView
    }
}
