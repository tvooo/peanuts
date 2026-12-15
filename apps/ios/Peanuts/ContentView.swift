import PeanutsCore
import SwiftUI

struct ContentView: View {
    @Environment(Peanuts.self) private var peanuts
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if peanuts.fingerprint != nil {
                LedgersView()
            } else {
                SetupView()
            }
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
