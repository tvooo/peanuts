import PeanutsCore
import SwiftUI

@main
struct PeanutsApp: App {
    @State private var peanuts: Peanuts?
    @State private var failure: String?

    var body: some Scene {
        WindowGroup {
            Group {
                if let peanuts {
                    ContentView().environment(peanuts)
                } else if let failure {
                    ContentUnavailableView("Can’t Open Data", systemImage: "exclamationmark.triangle", description: Text(failure))
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.pnGround.ignoresSafeArea())
            .foregroundStyle(Color.pnInk)
            .tint(.pnSelection)
            .preferredColorScheme(.light)
            .task { await open() }
        }
    }

    private func open() async {
        guard peanuts == nil else { return }
        do {
            let dir = URL.applicationSupportDirectory
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            peanuts = try await Peanuts.open(directory: dir)
        } catch {
            failure = "\(error)"
        }
    }
}
