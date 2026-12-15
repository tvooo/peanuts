import PeanutsCore
import SwiftUI

/// The ledgers this iPhone holds, by name; each opens its budget and accounts.
struct LedgersView: View {
    @Environment(Peanuts.self) private var peanuts
    @State private var settings = false

    var body: some View {
        let ledgers = peanuts.ledgers
        let readable = ledgers.filter { $0.name != nil }
        let waiting = ledgers.filter { $0.name == nil }
        NavigationStack {
            List {
                if let problem = problem {
                    Section {
                        Text(problem).font(.pnBody).foregroundStyle(Color.pnIssueInk)
                        Button("Settings") { settings = true }
                    }
                    .listRowBackground(Color.pnIssueFill)
                }
                Section {
                    ForEach(readable) { ledger in
                        NavigationLink {
                            LedgerView(space: ledger.id)
                        } label: {
                            Text(ledger.name!.isEmpty ? "Untitled" : ledger.name!).font(.pnBody)
                        }
                    }
                    if readable.isEmpty {
                        Text(peanuts.phase == .syncing ? "Syncing…" : "No ledgers yet.").font(.pnBody).foregroundStyle(Color.pnInkMuted)
                    }
                } header: {
                    Label12("Ledgers")
                }
                if !waiting.isEmpty {
                    Section {
                        ForEach(waiting) { _ in
                            Text("Shared ledger").font(.pnBody).foregroundStyle(Color.pnInkMuted)
                        }
                    } header: {
                        Label12("Waiting")
                    } footer: {
                        Text("Shared with you, but not open yet: accept it in the web app.")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.pnGround)
            .navigationTitle("Ledgers")
            .refreshable { await peanuts.sync() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Settings", systemImage: "gearshape") { settings = true }
                }
            }
            .sheet(isPresented: $settings) { SettingsView() }
        }
    }

    private var problem: String? {
        switch peanuts.phase {
        case .wrongPerson: "This iPhone holds \(peanuts.owner?.name ?? "someone")’s data but is paired as \(peanuts.paired?.name ?? "someone else"). Syncing is paused."
        case .unpaired: "This iPhone isn’t paired anymore. Its ledgers are kept; pair again in Settings."
        case .stopped: peanuts.phase.problem
        default: nil
        }
    }
}
