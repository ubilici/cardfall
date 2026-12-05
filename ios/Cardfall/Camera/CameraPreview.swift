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

    func toView(_ p: Point) -> CGPoint {
        guard let l = view?.previewLayer else { return .zero }
        return l.layerPointConverted(fromCaptureDevicePoint: CGPoint(x: p.x, y: p.y))
    }

    func toFrame(_ p: CGPoint) -> Point {
        guard let l = view?.previewLayer else { return Point(x: 0, y: 0) }
        let d = l.captureDevicePointConverted(fromLayerPoint: p)
        return Point(x: Double(d.x), y: Double(d.y))
    }

    /// The picture's rectangle in the view (aspect fit).
    var pictureRect: CGRect {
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
