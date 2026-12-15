import PeanutsCore
import SwiftUI

struct ContentView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.scenePhase) private var scenePhase
    @Binding var link: Enrollment.Link?
    @State private var pairing = Pairing()
    @State private var confirming: Enrollment.Link?

    var body: some View {
        Group {
            if peanuts.fingerprint != nil {
                HomeView()
            } else {
                SetupView()
            }
        }
        .onChange(of: link?.code, initial: true) {
            guard let link else { return }
            self.link = nil
            // Pairing again uses up the code and adds a device on the server: ask first
            if peanuts.paired != nil { confirming = link } else { pair(link) }
        }
        .confirmationDialog("Pair this iPhone again?", isPresented: Binding { confirming != nil } set: { if !$0 { confirming = nil } },
                            titleVisibility: .visible, presenting: confirming) { link in
            Button("Pair with \(link.server.host() ?? "the server")") {
                confirming = nil
                pair(link)
            }
            Button("Cancel", role: .cancel) { confirming = nil }
        } message: { _ in
            Text("It’s already paired. Its data is kept.")
        }
        .overlay {
            if pairing.busy {
                ProgressView("Pairing…")
                    .padding(24)
                    .background(.regularMaterial, in: .rect(cornerRadius: 12))
            }
        }
        .alert("Couldn’t Pair", isPresented: Binding { pairing.error != nil && !pairing.busy } set: { if !$0 { pairing.error = nil } }) {
            Button("OK") { pairing.error = nil }
        } message: {
            Text(pairing.error ?? "")
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            if phase != .inactive { peanuts.setActive(phase == .active) }
        }
        .alert("Access Lost", isPresented: .constant(peanuts.discardQuestion != nil), presenting: peanuts.discardQuestion) { q in
            Button("Delete", role: .destructive) { q.answer(true) }
            Button("Keep", role: .cancel) { q.answer(false) }
        } message: { q in
            Text("This iPhone can no longer sync \(q.spaces.count == 1 ? "a ledger" : "\(q.spaces.count) ledgers"), possibly because the server was restored from a backup. Delete \(q.spaces.count == 1 ? "it" : "them") from this iPhone?")
        }
    }

    private func pair(_ link: Enrollment.Link) {
        Task { await pairing.pair(link: link, peanuts) }
    }
}

extension Peanuts {
    /// Why syncing doesn't work, to show with the ledgers; nil while it does, or while this iPhone is just offline.
    var syncProblem: String? {
        switch phase {
        case .wrongPerson: "This iPhone holds \(owner?.name ?? "someone")’s data but is paired as \(paired?.name ?? "someone else"). Syncing is paused."
        case .unpaired: "This iPhone isn’t paired anymore. Its ledgers are kept; pair again in Settings."
        case .stopped: phase.problem
        default: nil
        }
    }
}

extension Peanuts.Phase {
    var label: String {
        switch self {
        case .idle: "Synced"
        case .syncing: "Syncing…"
        case .offline: "Offline"
        case .unpaired: "Not paired"
        case .wrongPerson: "Paired as someone else"
        case .stopped: "Sync stopped"
        }
    }

    /// What went wrong, if anything.
    var problem: String? {
        switch self {
        case .offline: errorText("network")
        case .unpaired: errorText("unauthorized")
        case .stopped(let code): errorText(code)
        default: nil
        }
    }
}

func errorText(_ code: String) -> String {
    switch code {
    case "bad_code": "That code is wrong or has expired."
    case "slow_down": "Too many attempts. Wait a minute."
    case "network": "The server can’t be reached."
    case "unauthorized": "This iPhone isn’t paired anymore."
    case "bad_request", "unsupported_protocol": "The server doesn’t understand this version of Peanuts."
    case "cursor_ahead": "The server lost data this iPhone has. Its operator must restore a backup."
    default: "The server refused it (\(code))."
    }
}
