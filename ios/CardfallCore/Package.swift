// swift-tools-version:5.9
// Platform-independent Cardfall logic (Foundation only): parsing, recognition flow, Scryfall, prices,
// inventory, CSV, backup, sound synthesis. Unit-tested with `swift test`; the iOS app links it.
import PackageDescription

let package = Package(
    name: "CardfallCore",
    platforms: [.iOS(.v18), .macOS(.v14)],
    products: [.library(name: "CardfallCore", targets: ["CardfallCore"])],
    targets: [
        .target(name: "CardfallCore"),
        .testTarget(name: "CardfallCoreTests", dependencies: ["CardfallCore"]),
    ]
)
