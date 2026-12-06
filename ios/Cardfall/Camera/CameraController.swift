import AVFoundation
import CardfallCore
import UIKit

/// The camera: one back lens, a high-resolution 4:2:0 video stream (the luma plane goes straight into motion
/// detection and OCR), close focus and focus/exposure metered on the collector line. Frames are delivered
/// unrotated (landscape sensor orientation); calibration corners live in that space.
final class CameraController: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    let session = AVCaptureSession()
    let videoQueue = DispatchQueue(label: "cardfall.camera.frames", qos: .userInitiated)
    private let sessionQueue = DispatchQueue(label: "cardfall.camera.session")
    private let output = AVCaptureVideoDataOutput()
    private(set) var device: AVCaptureDevice?
    private var input: AVCaptureDeviceInput?

    /// Called on `videoQueue` for every frame.
    var onFrame: (@Sendable (CVPixelBuffer) -> Void)?

    @Published private(set) var running = false
    @Published private(set) var label = ""
    @Published private(set) var hasTorch = false
    @Published private(set) var torchOn = false
    /// Torch brightness while on (0–1).
    @Published private(set) var torchLevel: Float = 0

    /// Demo mode (simulator, no camera): shows the torch button as it is on a phone, optionally lit.
    func showTorchForDemo(level: Float? = nil) {
        hasTorch = true
        torchOn = level != nil
        torchLevel = level ?? 0
    }

    /// Raw `videoZoomFactor`; on a virtual (multi-lens) device 1.0 is the ultra-wide.
    @Published private(set) var zoom: CGFloat = 1
    @Published private(set) var minZoom: CGFloat = 1
    @Published private(set) var maxZoom: CGFloat = 1
    /// Zoom factor that shows the main (wide) lens: the "1×" the user knows from the Camera app.
    @Published private(set) var wideZoom: CGFloat = 1
    @Published private(set) var lensPosition: Float = 0

    enum CameraError: LocalizedError {
        case denied, noCamera

        var errorDescription: String? {
            switch self {
            case .denied: return "Camera access is off. Allow it in Settings → Cardfall → Camera."
            case .noCamera: return "No back camera found."
            }
        }
    }

    static func requestAccess() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
        default: return false
        }
    }

    private static func pickDevice(_ lens: LensChoice) -> AVCaptureDevice? {
        let types: [AVCaptureDevice.DeviceType]
        switch lens {
        // Multi-lens devices switch to the ultra-wide when the subject is closer than the wide lens can focus.
        case .auto: types = [.builtInTripleCamera, .builtInDualWideCamera, .builtInWideAngleCamera]
        case .wide: types = [.builtInWideAngleCamera]
        case .ultraWide: types = [.builtInUltraWideCamera, .builtInWideAngleCamera]
        }
        for t in types {
            if let d = AVCaptureDevice.default(t, for: .video, position: .back) { return d }
        }
        return nil
    }

    /// (Re)configures and starts the session.
    func start(settings: Settings, zoom wanted: Double?, lensPosition: Double?) async throws {
        guard await Self.requestAccess() else { throw CameraError.denied }
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
            sessionQueue.async {
                do {
                    try self.configure(settings: settings, zoom: wanted, lensPosition: lensPosition)
                    if !self.session.isRunning { self.session.startRunning() }
                    cont.resume()
                } catch {
                    cont.resume(throwing: error)
                }
            }
        }
        await MainActor.run { self.running = true }
        publishState()
    }

    func stop() {
        sessionQueue.async {
            if self.session.isRunning { self.session.stopRunning() }
            DispatchQueue.main.async {
                self.running = false
                self.torchOn = false
            }
        }
    }

    private func configure(settings: Settings, zoom wanted: Double?, lensPosition: Double?) throws {
        guard let dev = Self.pickDevice(settings.lens) else { throw CameraError.noCamera }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if device?.uniqueID != dev.uniqueID {
            if let input { session.removeInput(input) }
            let inp = try AVCaptureDeviceInput(device: dev)
            guard session.canAddInput(inp) else { throw CameraError.noCamera }
            session.addInput(inp)
            input = inp
            device = dev
        }
        let preset: AVCaptureSession.Preset = settings.resolution >= 2160 ? .hd4K3840x2160 : .hd1920x1080
        session.sessionPreset = session.canSetSessionPreset(preset) ? preset : .high
        if !session.outputs.contains(output) {
            output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
            output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self, queue: videoQueue)
            if session.canAddOutput(output) { session.addOutput(output) }
        }
        if let conn = output.connection(with: .video) {
            // Stabilisation crops and warps the picture differently frame to frame: the stand needs none.
            if conn.isVideoStabilizationSupported { conn.preferredVideoStabilizationMode = .off }
        }
        try dev.lockForConfiguration()
        defer { dev.unlockForConfiguration() }
        if dev.isAutoFocusRangeRestrictionSupported { dev.autoFocusRangeRestriction = .near }
        if dev.isSmoothAutoFocusSupported { dev.isSmoothAutoFocusEnabled = false }
        if dev.isLowLightBoostSupported { dev.automaticallyEnablesLowLightBoostWhenAvailable = true }
        dev.isSubjectAreaChangeMonitoringEnabled = false
        let wide = dev.virtualDeviceSwitchOverVideoZoomFactors.first.map { CGFloat(truncating: $0) } ?? 1
        let z = CGFloat(wanted ?? Double(wide))
        dev.videoZoomFactor = max(dev.minAvailableVideoZoomFactor, min(z, min(dev.maxAvailableVideoZoomFactor, 10)))
        if let lp = lensPosition, dev.isLockingFocusWithCustomLensPositionSupported, settings.lockFocus {
            dev.setFocusModeLocked(lensPosition: Float(lp), completionHandler: nil)
        } else if dev.isFocusModeSupported(.continuousAutoFocus) {
            dev.focusMode = .continuousAutoFocus
        }
        if dev.isExposureModeSupported(.continuousAutoExposure) { dev.exposureMode = .continuousAutoExposure }
    }

    private func publishState() {
        guard let d = device else { return }
        let wide = d.virtualDeviceSwitchOverVideoZoomFactors.first.map { CGFloat(truncating: $0) } ?? 1
        let state = (d.localizedName, d.hasTorch, d.torchMode == .on, d.videoZoomFactor, d.minAvailableVideoZoomFactor,
                     min(d.maxAvailableVideoZoomFactor, 10), wide, d.lensPosition)
        let level = d.torchMode == .on ? d.torchLevel : 0
        DispatchQueue.main.async {
            (self.label, self.hasTorch, self.torchOn, self.zoom, self.minZoom, self.maxZoom, self.wideZoom, self.lensPosition) = state
            self.torchLevel = level
        }
    }

    func setZoom(_ z: CGFloat) {
        sessionQueue.async {
            guard let d = self.device, (try? d.lockForConfiguration()) != nil else { return }
            d.videoZoomFactor = max(d.minAvailableVideoZoomFactor, min(z, min(d.maxAvailableVideoZoomFactor, 10)))
            d.unlockForConfiguration()
            self.publishState()
        }
    }

    /// Torch on at `level` (0–1) or off. Does nothing while iOS has the torch disabled (e.g. phone too hot).
    func setTorch(_ on: Bool, level: Float = 1) {
        sessionQueue.async {
            guard let d = self.device, d.hasTorch, d.isTorchAvailable, (try? d.lockForConfiguration()) != nil else { return }
            if on {
                let l = max(0.01, min(level, AVCaptureDevice.maxAvailableTorchLevel, 1))
                try? d.setTorchModeOn(level: l)
            } else {
                d.torchMode = .off
            }
            d.unlockForConfiguration()
            self.publishState()
        }
    }

    /// Focus and expose on a point (normalised, unrotated frame coordinates). With `lockAfter`, focus is
    /// locked once it settled; the lens position is returned for the calibration.
    func meter(at p: CGPoint, lockAfter: Bool) async -> Double? {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            sessionQueue.async {
                if let d = self.device, (try? d.lockForConfiguration()) != nil {
                    if d.isFocusPointOfInterestSupported { d.focusPointOfInterest = p }
                    if d.isFocusModeSupported(.autoFocus) { d.focusMode = .autoFocus } else if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
                    if d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = p }
                    if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
                    d.unlockForConfiguration()
                }
                cont.resume()
            }
        }
        // Give autofocus time to settle.
        for _ in 0..<20 {
            try? await Task.sleep(nanoseconds: 100_000_000)
            if device?.isAdjustingFocus == false { break }
        }
        guard let d = device else { return nil }
        if !lockAfter {
            sessionQueue.async {
                if (try? d.lockForConfiguration()) != nil {
                    if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
                    d.unlockForConfiguration()
                }
            }
            publishState()
            return nil
        }
        let lp = d.lensPosition
        sessionQueue.async {
            if (try? d.lockForConfiguration()) != nil {
                if d.isLockingFocusWithCustomLensPositionSupported { d.setFocusModeLocked(lensPosition: lp, completionHandler: nil) } else if d.isFocusModeSupported(.locked) { d.focusMode = .locked }
                d.unlockForConfiguration()
            }
        }
        publishState()
        return Double(lp)
    }

    /// Back to continuous autofocus (e.g. recalibration).
    func unlockFocus() {
        sessionQueue.async {
            guard let d = self.device, (try? d.lockForConfiguration()) != nil else { return }
            if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
            d.unlockForConfiguration()
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        onFrame?(pb)
    }
}
