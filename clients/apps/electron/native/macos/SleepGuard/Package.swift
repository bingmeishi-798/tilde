// swift-tools-version: 6.2

import PackageDescription

let package = Package(
    name: "TildeSleepGuard",
    platforms: [
        .macOS(.v13),
    ],
    products: [
        .executable(name: "TildeSleepGuard", targets: ["TildeSleepGuard"]),
    ],
    targets: [
        .executableTarget(name: "TildeSleepGuard"),
    ]
)
