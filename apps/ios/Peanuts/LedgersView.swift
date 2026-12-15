import PeanutsCore
import SwiftUI

/// The ledger opened last, or the ledgers to pick one from.
struct HomeView: View {
    @Environment(Peanuts.self) private var peanuts
    @AppStorage("ledger") private var current = ""

    var body: some View {
        if peanuts.ledgers.contains(where: { $0.id == current && $0.name != nil }) {
            LedgerView(space: current, current: $current).id(current)
        } else {
            NavigationStack {
                LedgersView(current: current) { current = $0 }
            }
        }
    }
}

/// The ledgers this iPhone holds, by name, to pick one from.
struct LedgersView: View {
    @Environment(Peanuts.self) private var peanuts
    /// The ledger open, if any.
    let current: String
    let pick: (String) -> Void
    @State private var settings = false

    var body: some View {
        let ledgers = peanuts.ledgers
        let readable = ledgers.filter { $0.name != nil }
        let waiting = ledgers.filter { $0.name == nil }
        List {
            if let problem = peanuts.syncProblem {
                Section {
                    Text(problem).font(.pnBody).foregroundStyle(Color.pnIssueInk)
                    Button("Settings") { settings = true }
                }
                .listRowBackground(Color.pnIssueFill)
            }
            Section {
                ForEach(readable) { ledger in
                    Button { pick(ledger.id) } label: {
                        HStack {
                            Text(ledger.name!.isEmpty ? "Untitled" : ledger.name!).font(.pnBody).foregroundStyle(Color.pnInk)
                            Spacer()
                            if ledger.id == current {
                                Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.pnSelection)
                            }
                        }
                    }
                    .accessibilityAddTraits(ledger.id == current ? .isSelected : [])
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
