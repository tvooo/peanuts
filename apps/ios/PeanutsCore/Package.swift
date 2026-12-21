// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "PeanutsCore",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [.library(name: "PeanutsCore", targets: ["PeanutsCore"])],
    targets: [
        .target(name: "PeanutsCore"),
        .testTarget(name: "PeanutsCoreTests", dependencies: ["PeanutsCore"], exclude: ["crypto.json", "golden"]),
    ]
)
