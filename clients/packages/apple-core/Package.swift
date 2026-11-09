// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "TildeCore",
    platforms: [.iOS(.v18), .watchOS(.v11), .macOS(.v14)],
    products: [.library(name: "TildeCore", targets: ["TildeCore"])],
    targets: [
        .target(name: "TildeCore"),
        .testTarget(name: "TildeCoreTests", dependencies: ["TildeCore"])
    ]
)
