// swift-tools-version:6.0
// Cardfall logic shared by the iOS app and the tools.
//  - CardfallCore: platform-independent logic (Foundation only): parsing, recognition flow, Scryfall, prices,
//    inventory, CSV, backup, sound synthesis.
//  - CardfallVision: Apple Vision text recognition and the collector OCR passes (iOS + macOS).
//  - cardfall-replay: macOS command-line replay of a debug export with Vision (compare with the web app's
//    Tesseract replay, scripts/replay.mjs).
// Unit-tested with `swift test` on macOS; the iOS app links the two libraries.
import PackageDescription

let package = Package(
    name: "CardfallCore",
    platforms: [.iOS(.v18), .macOS(.v14)],
    products: [
        .library(name: "CardfallCore", targets: ["CardfallCore"]),
        .library(name: "CardfallVision", targets: ["CardfallVision"]),
        .executable(name: "cardfall-replay", targets: ["cardfall-replay"]),
    ],
    targets: [
        .target(name: "CardfallCore"),
        .target(name: "CardfallVision", dependencies: ["CardfallCore"]),
        .executableTarget(name: "cardfall-replay", dependencies: ["CardfallCore", "CardfallVision"]),
        .testTarget(name: "CardfallCoreTests", dependencies: ["CardfallCore"]),
        .testTarget(name: "CardfallVisionTests", dependencies: ["CardfallVision", "CardfallCore"]),
    ],
    swiftLanguageModes: [.v5]
)
